//! The agent door (alpha.16 L4, FABLE-ORCA-LEARN-PLAN 5.3 producer 2): a run that cannot go on without the person's choice calls
//! the tool `ask.user`. The tool raises ONE "Cần bạn" card (the sidecar's card store, `__host.cardsAsk`) and the run ends with the
//! stop reason `needs_you`. Nothing waits: the person's answer, whenever it comes, starts a NEW run (plan D7), built here from the
//! chain record this module keeps in `<data>/agent/asks.json`.
//!
//! Security contract (the part the gate reviews hardest):
//!   * The question, the context and the option labels are MODEL text. They are never trusted text for the taint rules: a tapped
//!     option tells the next run which choice was picked, but its label grounds nothing (not a typed text, not a path, not an MCP
//!     argument). Only an answer the person typed in their own words joins the trusted text, next to the first sentence.
//!   * A run that read tainted text marks its chain tainted, and every later run of the chain starts tainted.
//!   * At most `MAX_ASKS` asks in one chain; the next one is refused (`ask_limit`) and ends the task.
//!   * Secrets are masked (`redact::redact_secrets`) in what the model wrote before it leaves the loop or is stored, and in the
//!     person's sentence and typed answers before they are stored: the next run is built from the masked chain, so a secret the
//!     person typed reaches the first run only (it cannot be typed or sent by a resumed run).
//!
//! Trust note: `asks.json` is a host file under the data dir, read back as trusted, like `saved-steps.json`.
use crate::cancel::Cancel;
use crate::loop_run::StopReason;
use crate::redact::redact_secrets;
use crate::tool_gate::{ArgKind, Cap, Param, Tool, ToolSpec};
use crate::transport::{RpcCall, TransportError};
use crate::types::{unix_ms, ToolResult};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::Mutex;

pub const ASK_TOOL: &str = "ask.user";
/// Asks in one chain (the first run and the runs its answers start). The next ask is refused and the task ends.
pub const MAX_ASKS: usize = 3;
/// The sidecar's host-only method that raises a run's card (cards.mjs `open`, source type `run`).
pub const CARDS_ASK_METHOD: &str = "__host.cardsAsk";
/// The longest typed answer (the card store's `answerTextChars`).
pub const ANSWER_CHARS: usize = 500;
/// Chains kept in the file; the oldest go first.
const KEEP_CHAINS: usize = 50;
const OPTION_IDS: [&str; 4] = ["o1", "o2", "o3", "o4"];

/// The person's answer to one ask.
#[derive(Debug, Clone, PartialEq)]
pub enum Answer {
    /// A tapped option (its id). The label is model text.
    Option(String),
    /// Their own words.
    Text(String),
}

/// One ask of a chain: what the card showed (as the card store kept it) and the answer.
#[derive(Debug, Clone, PartialEq)]
pub struct Ask {
    pub card: String,
    pub run: String,
    pub question: String,
    pub context: String,
    pub options: Vec<(String, String)>,
    pub recommended: Option<String>,
    pub answer: Option<Answer>,
}

/// A task that asked: the person's first sentence, whether any of its runs read tainted text, and its asks in order.
#[derive(Debug, Clone, PartialEq)]
pub struct Chain {
    /// The id of the first run.
    pub id: String,
    pub sentence: String,
    pub tainted: bool,
    pub created_ms: u64,
    pub asks: Vec<Ask>,
}

impl Ask {
    fn label(&self, id: &str) -> Option<&str> {
        self.options.iter().find(|(o, _)| o == id).map(|(_, l)| l.as_str())
    }

    fn to_json(&self) -> Value {
        let answer = match &self.answer {
            None => Value::Null,
            Some(Answer::Option(o)) => json!({ "option": o }),
            Some(Answer::Text(t)) => json!({ "text": redact_secrets(t) }),
        };
        json!({ "card": self.card, "run": self.run, "question": self.question, "context": self.context,
            "options": self.options.iter().map(|(id, label)| json!({ "id": id, "label": label })).collect::<Vec<_>>(),
            "recommended": self.recommended, "answer": answer })
    }

    fn from_json(v: &Value) -> Option<Ask> {
        let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
        let options = v.get("options")?.as_array()?.iter().map(|o| Some((o.get("id")?.as_str()?.to_string(), o.get("label")?.as_str()?.to_string()))).collect::<Option<Vec<_>>>()?;
        let answer = match v.get("answer") {
            None | Some(Value::Null) => None,
            Some(a) => Some(match (a.get("option").and_then(Value::as_str), a.get("text").and_then(Value::as_str)) {
                (Some(o), None) => Answer::Option(o.to_string()),
                (None, Some(t)) => Answer::Text(t.to_string()),
                _ => return None,
            }),
        };
        Some(Ask { card: s("card")?, run: s("run")?, question: s("question")?, context: s("context").unwrap_or_default(), options, recommended: s("recommended"), answer })
    }

    /// The ask as the card store returned the card it raised (its cleaned title, context and options).
    pub fn from_card(card: &Value, run: &str) -> Option<Ask> {
        let options = card.get("options")?.as_array()?.iter().map(|o| Some((o.get("id")?.as_str()?.to_string(), o.get("label")?.as_str()?.to_string()))).collect::<Option<Vec<_>>>()?;
        Some(Ask {
            card: card.get("id")?.as_str()?.to_string(),
            run: run.to_string(),
            question: card.get("title")?.as_str()?.to_string(),
            context: card.get("context").and_then(Value::as_str).unwrap_or_default().to_string(),
            options,
            recommended: card.get("recommended").and_then(Value::as_str).map(str::to_string),
            answer: None,
        })
    }
}

impl Chain {
    pub fn new(id: &str, sentence: &str) -> Chain {
        Chain { id: id.to_string(), sentence: sentence.to_string(), tainted: false, created_ms: unix_ms(), asks: Vec::new() }
    }

    /// The trusted text of the chain's next run: the first sentence and every answer the person TYPED. Option labels never.
    pub fn person_words(&self) -> Vec<String> {
        let mut words = vec![self.sentence.clone()];
        words.extend(self.asks.iter().filter_map(|a| match &a.answer {
            Some(Answer::Text(t)) => Some(t.clone()),
            _ => None,
        }));
        words
    }

    /// The user message of the chain's next run: the first sentence, then each question and its answer.
    pub fn next_message(&self) -> String {
        let mut m = format!("{}\n\nEarlier in this task you stopped and asked the person. Their answers:", self.sentence);
        for (n, a) in self.asks.iter().enumerate() {
            let choices = a.options.iter().map(|(_, l)| l.as_str()).collect::<Vec<_>>().join(" | ");
            m.push_str(&format!("\nQuestion {}: {}\nChoices you offered: {}", n + 1, a.question, choices));
            match &a.answer {
                Some(Answer::Option(o)) => m.push_str(&format!("\nThe person picked: {}", a.label(o).unwrap_or(o))),
                Some(Answer::Text(t)) => m.push_str(&format!("\nThe person wrote: {t}")),
                None => m.push_str("\nNo answer yet."),
            }
        }
        m.push_str("\nGo on with the task using these answers. Do not ask the same question again.");
        m
    }

    fn to_json(&self) -> Value {
        json!({ "id": self.id, "sentence": redact_secrets(&self.sentence), "tainted": self.tainted, "createdMs": self.created_ms, "asks": self.asks.iter().map(Ask::to_json).collect::<Vec<_>>() })
    }

    fn from_json(v: &Value) -> Option<Chain> {
        Some(Chain {
            id: v.get("id")?.as_str()?.to_string(),
            sentence: v.get("sentence")?.as_str()?.to_string(),
            tainted: v.get("tainted")?.as_bool()?,
            created_ms: v.get("createdMs")?.as_u64()?,
            asks: v.get("asks")?.as_array()?.iter().map(Ask::from_json).collect::<Option<Vec<_>>>()?,
        })
    }
}

/// One process-wide lock for every read-modify-write of the file (a run that ends and an answer can meet).
static FILE_LOCK: Mutex<()> = Mutex::new(());

/// `<data>/agent/asks.json`: `{ "chains": [...] }`, newest last, at most `KEEP_CHAINS`.
pub struct ChainStore {
    path: PathBuf,
}

impl ChainStore {
    pub fn new(path: PathBuf) -> ChainStore {
        ChainStore { path }
    }

    pub fn for_data_dir(data_dir: &Path) -> ChainStore {
        ChainStore::new(data_dir.join("agent").join("asks.json"))
    }

    /// Every chain. A missing file is empty; a file that cannot be read or parsed is an error (an answer must never resume a
    /// chain this module cannot vouch for).
    pub fn load(&self) -> Result<Vec<Chain>, String> {
        let text = match std::fs::read_to_string(&self.path) {
            Ok(t) => t,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(format!("asks.json: {e}")),
        };
        let v: Value = serde_json::from_str(&text).map_err(|e| format!("asks.json: {e}"))?;
        v.get("chains").and_then(Value::as_array).ok_or("asks.json: no chains list")?.iter().map(|c| Chain::from_json(c).ok_or_else(|| "asks.json: a chain is malformed".to_string())).collect()
    }

    fn write(&self, chains: &[Chain]) -> Result<(), String> {
        let skip = chains.len().saturating_sub(KEEP_CHAINS);
        let text = json!({ "chains": chains[skip..].iter().map(Chain::to_json).collect::<Vec<_>>() }).to_string();
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("asks.json: {e}"))?;
        }
        let staged = self.path.with_extension("json.tmp");
        std::fs::write(&staged, text).map_err(|e| format!("asks.json: {e}"))?;
        std::fs::rename(&staged, &self.path).map_err(|e| format!("asks.json: {e}"))
    }

    /// Stores the chain (replacing the record with its id).
    pub fn record(&self, chain: &Chain) -> Result<(), String> {
        let _g = FILE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let mut chains = self.load()?;
        chains.retain(|c| c.id != chain.id);
        chains.push(chain.clone());
        self.write(&chains)
    }

    /// The person's answer to the card `card` (`{ option }` or `{ text }`): recorded once, and the chain returned for the next
    /// run. Codes: unknown_card, already_answered, bad_option, bad_text, bad_answer, store_unreadable, store_failed.
    pub fn answer(&self, card: &str, answer: &Value) -> Result<Chain, &'static str> {
        let _g = FILE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let mut chains = self.load().map_err(|_| "store_unreadable")?;
        let chain = chains.iter_mut().find(|c| c.asks.iter().any(|a| a.card == card)).ok_or("unknown_card")?;
        let ask = chain.asks.iter_mut().find(|a| a.card == card).ok_or("unknown_card")?;
        if ask.answer.is_some() {
            return Err("already_answered");
        }
        let picked = match (answer.get("option").and_then(Value::as_str), answer.get("text").and_then(Value::as_str)) {
            (Some(o), None) if ask.label(o).is_some() => Answer::Option(o.to_string()),
            (Some(_), None) => return Err("bad_option"),
            (None, Some(t)) => {
                let t = t.trim();
                if t.is_empty() || t.chars().count() > ANSWER_CHARS || t.chars().any(|c| c.is_control() && c != '\n') {
                    return Err("bad_text");
                }
                Answer::Text(redact_secrets(t))
            }
            _ => return Err("bad_answer"),
        };
        ask.answer = Some(picked);
        let out = chain.clone();
        self.write(&chains).map_err(|_| "store_failed")?;
        Ok(out)
    }
}

/// What the host adds to a task so it may ask: the card store's rpc, the chain file, and the chain this run continues (None: a
/// new task whose chain starts with this run).
pub struct AskSetup {
    pub cards: Box<dyn RpcCall>,
    pub store: PathBuf,
    pub resume: Option<Chain>,
}

/// The `ask.user` tool of one run.
pub struct AskUserTool {
    spec: ToolSpec,
    cards: Box<dyn RpcCall>,
    chain_id: String,
    asks_before: usize,
    raised: Rc<RefCell<Option<Value>>>,
}

impl AskUserTool {
    /// `asks_before`: asks the chain already made. The card the run raised is readable through `raised()` once the run ends.
    pub fn new(cards: Box<dyn RpcCall>, chain_id: &str, asks_before: usize) -> AskUserTool {
        AskUserTool {
            spec: ToolSpec {
                name: ASK_TOOL,
                description: "Ask the person to choose, when the task cannot go on without a decision only they can make. \
This ENDS the run: the question waits on a card and their answer starts the next run. Ask once, only for a real choice, never for \
something you can decide or look up yourself. options: 2 to 4 short choices separated by ' | '. recommended: the choice you suggest \
(its text or its number).",
                cap: Cap::AskUser,
                params: vec![
                    Param { name: "question", required: true, kind: ArgKind::Plain, values: None },
                    Param { name: "context", required: false, kind: ArgKind::Plain, values: None },
                    Param { name: "options", required: true, kind: ArgKind::Plain, values: None },
                    Param { name: "recommended", required: false, kind: ArgKind::Plain, values: None },
                ],
                available: true,
                taints: false,
            },
            cards,
            chain_id: chain_id.to_string(),
            asks_before,
            raised: Rc::new(RefCell::new(None)),
        }
    }

    pub fn raised(&self) -> Rc<RefCell<Option<Value>>> {
        self.raised.clone()
    }

    /// The card the store is asked to raise, built from the model's arguments with every secret masked.
    fn card_spec(&self, args: &Value) -> Result<Value, ToolResult> {
        let text = |k: &str| args.get(k).and_then(Value::as_str).map(|s| redact_secrets(s.trim())).unwrap_or_default();
        let question = text("question");
        if question.is_empty() {
            return Err(ToolResult::err("bad_args", "the question is empty"));
        }
        let labels: Vec<String> = text("options").split('|').map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect();
        if labels.len() < 2 || labels.len() > OPTION_IDS.len() {
            return Err(ToolResult::err("options_count", "give 2 to 4 choices separated by ' | '"));
        }
        let rec = text("recommended");
        let recommended = if rec.is_empty() {
            None
        } else {
            let by_number = rec.trim_end_matches('.').parse::<usize>().ok().filter(|n| (1..=labels.len()).contains(n)).map(|n| n - 1);
            let by_label = labels.iter().position(|l| l.to_lowercase() == rec.to_lowercase());
            match by_number.or(by_label) {
                Some(i) => Some(OPTION_IDS[i]),
                None => return Err(ToolResult::err("bad_recommended", "recommended must be one of the choices (its text or its number)")),
            }
        };
        let options: Vec<Value> = labels.iter().zip(OPTION_IDS).map(|(l, id)| json!({ "id": id, "label": l })).collect();
        Ok(json!({ "ref": self.chain_id, "title": question, "context": text("context"), "options": options, "recommended": recommended }))
    }
}

impl Tool for AskUserTool {
    fn spec(&self) -> &ToolSpec {
        &self.spec
    }

    fn execute(&mut self, args: &Value, cancel: &Cancel) -> ToolResult {
        if self.asks_before >= MAX_ASKS {
            return ToolResult::err("ask_limit", &format!("this task already asked the person {MAX_ASKS} times: no more questions, the task ends here"));
        }
        if self.raised.borrow().is_some() {
            return ToolResult::err("one_at_a_time", "this run already asked");
        }
        let spec = match self.card_spec(args) {
            Ok(s) => s,
            Err(r) => return r,
        };
        match self.cards.call(CARDS_ASK_METHOD, json!([spec]), cancel) {
            Ok(v) if v.get("ok") == Some(&json!(true)) && v["card"]["id"].is_string() => {
                let id = v["card"]["id"].as_str().unwrap_or_default().to_string();
                *self.raised.borrow_mut() = Some(v["card"].clone());
                ToolResult::ok(json!({ "asked": true, "card": id, "note": "The run ends now. The person's answer starts the next run." }))
            }
            Ok(v) => {
                let code = v.get("error").and_then(Value::as_str).filter(|c| c.len() <= 40 && c.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')).unwrap_or("card_refused");
                ToolResult::err(code, "the card store refused the question; fix it or go on without asking")
            }
            Err(TransportError::Cancelled) => ToolResult::err("cancelled", "the task was stopped"),
            Err(TransportError::Failed(c, _)) => ToolResult::err("cards_unavailable", &format!("the card store did not answer ({c})")),
        }
    }

    fn ends_run(&self, result: &ToolResult) -> Option<StopReason> {
        if result.ok {
            return self.raised.borrow().as_ref().and_then(|c| c["id"].as_str()).map(|id| StopReason::NeedsYou(id.to_string()));
        }
        (result.error.as_deref() == Some("ask_limit")).then_some(StopReason::AskLimit)
    }
}
