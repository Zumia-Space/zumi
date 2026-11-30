//! alpha.16 L4, the agent door (FABLE-ORCA-LEARN-PLAN 5.3 producer 2 and the L4 rows of 5.5): `ask.user` raises one "Cần bạn" card
//! and ends the run `needs_you`; the person's answer starts the next run; the question and the option labels are model text, never
//! the person's words. Every run goes through the real runner, gate and loop; the model is a fixture, the sidecar a fake that
//! answers `__host.cardsAsk` like cards.mjs and `memory.add` like the notes store, the hands helper `zumi-hands-fake`.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use zumi_agent_loop::ask_user::{AskSetup, Chain, ChainStore, MAX_ASKS};
use zumi_agent_loop::cancel::Cancel;
use zumi_agent_loop::loop_run::{Meter, Outcome, StopReason};
use zumi_agent_loop::mcp_http::McpServerConfig;
use zumi_agent_loop::runner::{run_task_with, HandsOpts, ModelSource, TaskExtras, TaskOpts};
use zumi_agent_loop::runs::{ResumeFn, Runs, TaskFn};
use zumi_agent_loop::transport::{RpcCall, TransportError};
use zumi_agent_loop::types::TurnResponse;

#[path = "common/mcp_fixture.rs"]
mod mcp_fixture;
use mcp_fixture::McpFixture;

type Calls = Arc<Mutex<Vec<(String, Value)>>>;

/// The sidecar: `__host.cardsAsk` raises a card the way cards.mjs `open` answers (id, cleaned fields), `memory.add` keeps a note.
#[derive(Clone, Default)]
struct Sidecar {
    calls: Calls,
}

impl Sidecar {
    fn named(&self, method: &str) -> Vec<Value> {
        self.calls.lock().unwrap().iter().filter(|(m, _)| m == method).map(|(_, p)| p.clone()).collect()
    }
}

impl RpcCall for Sidecar {
    fn call(&mut self, method: &str, params: Value, _c: &Cancel) -> Result<Value, TransportError> {
        let mut calls = self.calls.lock().unwrap();
        calls.push((method.to_string(), params.clone()));
        let n = calls.iter().filter(|(m, _)| m == method).count();
        match method {
            "__host.cardsAsk" => {
                let s = &params[0];
                Ok(json!({ "ok": true, "card": { "id": format!("c-{n:08x}"), "kind": "ask", "source": { "type": "run", "ref": s["ref"] }, "title": s["title"], "context": s["context"], "options": s["options"], "recommended": s["recommended"], "allowText": true, "state": "open" } }))
            }
            "memory.add" => Ok(json!({ "ok": true, "item": { "id": n } })),
            other => Err(TransportError::Failed("no_handler".into(), other.to_string())),
        }
    }
}

#[derive(Default)]
struct Count(u32);
impl Meter for Count {
    fn record_turn(&mut self, _r: &TurnResponse, _s: u32) -> Option<f64> {
        self.0 += 1;
        Some(0.0)
    }
}

struct Rig {
    root: PathBuf,
    side: Sidecar,
}

impl Rig {
    fn new(name: &str) -> Rig {
        let root = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("ask-user-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("files")).unwrap();
        std::fs::create_dir_all(root.join("audit")).unwrap();
        Rig { root, side: Sidecar::default() }
    }
    fn store(&self) -> ChainStore {
        ChainStore::new(self.asks_file())
    }
    fn asks_file(&self) -> PathBuf {
        self.root.join("agent").join("asks.json")
    }
    fn fixture(&self, name: &str, turns: Value) -> PathBuf {
        let p = self.root.join(format!("{name}.json"));
        std::fs::write(&p, json!({ "name": name, "model": "mock/loop-v1", "turns": turns }).to_string()).unwrap();
        p
    }
}

struct Run {
    out: Outcome,
    events: Vec<Value>,
    turns: u32,
    control: PathBuf,
    audit: PathBuf,
}

impl Run {
    fn typed(&self) -> String {
        std::fs::read_to_string(self.control.join("typed.txt")).unwrap_or_default()
    }
    fn refusals(&self, tool: &str) -> Vec<String> {
        let text = std::fs::read_to_string(&self.audit).unwrap_or_default();
        text.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).filter(|v| v["verb"] == format!("tool:{tool}") && v["code"].is_string()).map(|v| v["code"].as_str().unwrap().to_string()).collect()
    }
    fn tainted_context(&self) -> Vec<bool> {
        let text = std::fs::read_to_string(&self.audit).unwrap_or_default();
        text.lines()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .filter(|v| v["verb"] == "model_text")
            .filter_map(|v| serde_json::from_str::<Value>(v["detail"].as_str()?).ok()?.get("tainted_context")?.as_bool())
            .collect()
    }
}

/// What a run may use besides `ask.user` and `note.save`.
#[derive(Default)]
struct With {
    hands: bool,
    snapshot: Option<Value>,
    mcp: Option<String>,
}

fn run(r: &Rig, id: &str, sentence: &str, fixture: &Path, resume: Option<Chain>, with: With) -> Run {
    let control = r.root.join("control").join(id);
    std::fs::create_dir_all(&control).unwrap();
    if let Some(s) = &with.snapshot {
        std::fs::write(control.join("snapshot.json"), s.to_string()).unwrap();
    }
    let audit = r.root.join("audit").join(format!("{id}.jsonl"));
    let opts = TaskOpts {
        task_id: id.to_string(),
        sentence: sentence.to_string(),
        model: ModelSource::Mock { fixture: fixture.to_path_buf(), vars: Default::default() },
        hands: with.hands.then(|| HandsOpts { exe: PathBuf::from(env!("CARGO_BIN_EXE_zumi-hands-fake")), control_dir: control.clone(), workspace: r.root.join("files"), deadman_ms: 60_000, accept_key: None }),
        notes: Some(Box::new(r.side.clone())),
        reminders: None,
        loop_audit: audit.clone(),
        prior_usd: Ok(0.0),
        max_total_usd: None,
        cancel: Cancel::new(),
    };
    let mcp_servers = with.mcp.iter().map(|url| McpServerConfig::from_json("fx", &json!({ "type": "http", "url": url, "enabled": true })).unwrap()).collect();
    let extras = TaskExtras {
        consent_given: true,
        mcp_servers,
        ask_user: Some(AskSetup { cards: Box::new(r.side.clone()), store: r.asks_file(), resume }),
        ..Default::default()
    };
    let mut meter = Count::default();
    let mut events = Vec::new();
    let out = run_task_with(opts, extras, &mut meter, &mut |e| events.push(e)).expect("the task ran");
    Run { out, events, turns: meter.0, control, audit }
}

fn ask_call(question: &str, options: &str, recommended: &str) -> Value {
    json!({ "name": "ask.user", "args": { "question": question, "context": "Two ways to do it.", "options": options, "recommended": recommended } })
}

fn turn(text: &str, calls: Vec<Value>) -> Value {
    json!({ "text": text, "tool_calls": calls, "usage": { "in": 10, "out": 5 } })
}

fn answer_turn(text: &str) -> Value {
    json!({ "text": text, "usage": { "in": 10, "out": 5 } })
}

const GIFT: &str = "save a note about mom's birthday gift, ask me first whether to buy flowers or a cake";

// ---- after ask.user the run ends needs_you and does not continue ----

#[test]
fn l4_ask_user_ends_the_run_needs_you_raises_one_card_and_runs_nothing_after_it() {
    let r = Rig::new("ends");
    // The model asks and, in the same batch, tries to save a note; a second turn would also save one. Neither may happen.
    let fx = r.fixture("ask", json!([
        turn("I need to know which.", vec![ask_call("Flowers or a cake?", "Flowers | Cake", "2"), json!({ "name": "note.save", "args": { "text": "buy a cake" } })]),
        turn("never", vec![json!({ "name": "note.save", "args": { "text": "buy flowers" } })])
    ]));
    let run1 = run(&r, "chat-1", GIFT, &fx, None, With::default());
    let card = match &run1.out.stop {
        StopReason::NeedsYou(c) => c.clone(),
        other => panic!("want needs_you, got {other:?}"),
    };
    assert_eq!(run1.out.stop.code(), "needs_you");
    assert_eq!(run1.turns, 1, "no model turn after the ask");
    assert!(r.side.named("memory.add").is_empty(), "nothing after the ask ran, in the batch or later");
    let asks = r.side.named("__host.cardsAsk");
    assert_eq!(asks.len(), 1, "one card");
    let spec = &asks[0][0];
    assert_eq!(spec["ref"], "chat-1", "the card names the chain (the first run)");
    assert_eq!(spec["title"], "Flowers or a cake?");
    assert_eq!(spec["options"], json!([{ "id": "o1", "label": "Flowers" }, { "id": "o2", "label": "Cake" }]));
    assert_eq!(spec["recommended"], "o2", "a number names the choice");
    let stopped = run1.events.iter().find(|e| e["ev"] == "stopped").unwrap();
    assert_eq!((stopped["reason"].as_str(), stopped["detail"].as_str()), (Some("needs_you"), Some(card.as_str())));
    // The chain is on disk: the first sentence, one open ask.
    let chains = r.store().load().unwrap();
    assert_eq!(chains.len(), 1);
    assert_eq!((chains[0].id.as_str(), chains[0].sentence.as_str(), chains[0].tainted), ("chat-1", GIFT, false));
    assert_eq!(chains[0].asks.len(), 1);
    assert_eq!(chains[0].asks[0].card, card);
    assert!(chains[0].asks[0].answer.is_none());
}

#[test]
fn l4_the_answer_starts_the_next_run_with_the_sentence_the_question_and_the_answer_and_it_finishes() {
    let r = Rig::new("next");
    let fx1 = r.fixture("ask", json!([turn("", vec![ask_call("Flowers or a cake?", "Flowers | Cake", "Cake")])]));
    let run1 = run(&r, "chat-1", GIFT, &fx1, None, With::default());
    let StopReason::NeedsYou(card) = run1.out.stop.clone() else { panic!("{:?}", run1.out.stop) };
    let chain = r.store().answer(&card, &json!({ "option": "o2" })).expect("answered");
    assert_eq!(r.store().answer(&card, &json!({ "option": "o1" })).unwrap_err(), "already_answered", "an answer is final");
    let fx2 = r.fixture("save", json!([turn("", vec![json!({ "name": "note.save", "args": { "text": "Mom's birthday: buy a cake" } })]), answer_turn("Saved: buy a cake.")]));
    let run2 = run(&r, "chat-2", GIFT, &fx2, Some(chain), With::default());
    assert_eq!(run2.out.stop, StopReason::Done, "{:?}", run2.events);
    let user = run2.out.messages[1]["content"].as_str().unwrap();
    assert!(user.starts_with(GIFT), "the person's sentence first: {user}");
    assert!(user.contains("Flowers or a cake?") && user.contains("The person picked: Cake"), "{user}");
    assert_eq!(r.side.named("memory.add").len(), 1);
    assert_eq!(r.side.named("__host.cardsAsk").len(), 1, "no second card");
}

#[test]
fn l4_answers_are_checked_unknown_card_bad_option_bad_text() {
    let r = Rig::new("answers");
    let fx = r.fixture("ask", json!([turn("", vec![ask_call("Flowers or a cake?", "Flowers | Cake", "")])]));
    let StopReason::NeedsYou(card) = run(&r, "chat-1", GIFT, &fx, None, With::default()).out.stop else { panic!() };
    let s = r.store();
    assert_eq!(s.answer("c-forged", &json!({ "option": "o1" })).unwrap_err(), "unknown_card");
    assert_eq!(s.answer(&card, &json!({ "option": "o9" })).unwrap_err(), "bad_option");
    assert_eq!(s.answer(&card, &json!({ "text": "   " })).unwrap_err(), "bad_text");
    assert_eq!(s.answer(&card, &json!({ "text": "x".repeat(501) })).unwrap_err(), "bad_text");
    assert_eq!(s.answer(&card, &json!({})).unwrap_err(), "bad_answer");
    assert!(s.answer(&card, &json!({ "text": "a small cake, chocolate" })).is_ok(), "pass twin: own words");
}

// ---- a secret in the question is scrubbed before it is stored ----

#[test]
fn l4_a_secret_in_the_question_context_or_a_choice_never_reaches_the_card_or_the_chain_file() {
    let r = Rig::new("secret");
    // Built at run time: a key-shaped literal in the source is itself a finding (QR-16). Not a real key.
    let key = ["sk", "ant", "api03", &"Zq7XvB2mN9pL4kR8".repeat(3)].join("-");
    let key = key.as_str();
    let q = format!("Use the key {key} for the order?");
    let ask = json!({ "name": "ask.user", "args": { "question": q, "context": format!("token={key}"), "options": format!("Yes, use {key} | No"), "recommended": "No" } });
    let fx = r.fixture("ask", json!([turn("", vec![ask])]));
    let run1 = run(&r, "chat-1", GIFT, &fx, None, With::default());
    assert_eq!(run1.out.stop.code(), "needs_you", "{:?}", run1.events);
    let sent = r.side.named("__host.cardsAsk")[0].to_string();
    assert!(!sent.contains(key) && !sent.contains("Zq7XvB2mN9pL4kR8"), "the card spec holds no key: {sent}");
    assert!(sent.contains("redacted"), "the masked shape stays: {sent}");
    let file = std::fs::read_to_string(r.asks_file()).unwrap();
    assert!(file.contains("Use the key") && !file.contains("Zq7XvB2mN9pL4kR8"), "the stored question is the masked one: {file}");
    let audit = std::fs::read_to_string(&run1.audit).unwrap();
    assert!(!audit.contains("Zq7XvB2mN9pL4kR8"), "nor the audit");
}

#[test]
fn l4_a_secret_the_person_typed_in_the_sentence_or_an_answer_is_masked_in_the_chain_file() {
    let r = Rig::new("secret-sentence");
    let key = ["sk", "proj", &"Wd4FhJ8kL2mN6pQ1".repeat(2)].join("-");
    let sentence = format!("order the cake with my key {key}, ask me the size first");
    let fx = r.fixture("ask", json!([turn("", vec![ask_call("Which size?", "Small | Big", "")])]));
    let first = run(&r, "chat-1", &sentence, &fx, None, With::default());
    let StopReason::NeedsYou(card) = first.out.stop.clone() else { panic!("{:?}", first.events) };
    assert!(first.out.messages[1]["content"].as_str().unwrap().contains(&key), "the first run itself still gets the person's words as typed");
    let typed = format!("big, and the password: {}", "Hn5Rt8Yu2Io4".repeat(2));
    let chain = r.store().answer(&card, &json!({ "text": typed })).unwrap();
    let file = std::fs::read_to_string(r.asks_file()).unwrap();
    assert!(file.contains("order the cake with my key") && file.contains("redacted"), "the shape stays: {file}");
    assert!(!file.contains("Wd4FhJ8kL2mN6pQ1") && !file.contains("Hn5Rt8Yu2Io4"), "no secret on disk: {file}");
    assert!(!chain.next_message().contains("Wd4FhJ8kL2mN6pQ1") && !chain.next_message().contains("Hn5Rt8Yu2Io4"), "the next run is built from the masked chain");
}

// ---- a chain of 4 asks has its 4th refused ----

#[test]
fn l4_a_chain_of_four_asks_has_its_fourth_refused_and_the_task_ends() {
    let r = Rig::new("chain4");
    let fx = |n: usize| r.fixture(&format!("ask{n}"), json!([turn("", vec![ask_call(&format!("Question {n}?"), "A | B", "")]), answer_turn("never")]));
    let mut chain: Option<Chain> = None;
    for n in 1..=MAX_ASKS {
        let out = run(&r, &format!("chat-{n}"), GIFT, &fx(n), chain.clone(), With::default());
        let StopReason::NeedsYou(card) = out.out.stop.clone() else { panic!("ask {n}: {:?}", out.out.stop) };
        chain = Some(r.store().answer(&card, &json!({ "option": "o1" })).unwrap());
    }
    assert_eq!(chain.as_ref().unwrap().asks.len(), 3);
    let fourth = run(&r, "chat-4", GIFT, &fx(4), chain, With::default());
    assert_eq!(fourth.out.stop, StopReason::AskLimit, "{:?}", fourth.events);
    assert_eq!(fourth.out.stop.code(), "ask_limit");
    assert_eq!(fourth.turns, 1, "the task ends at the refused ask");
    assert_eq!(r.side.named("__host.cardsAsk").len(), 3, "no 4th card");
    assert_eq!(fourth.refusals("ask.user"), Vec::<String>::new(), "the gate let the call through; the tool refused it");
    assert_eq!(r.store().load().unwrap()[0].asks.len(), 3);
}

#[test]
fn l4_a_refused_card_is_told_to_the_model_and_the_run_goes_on() {
    let r = Rig::new("refused");
    // One choice only: the tool refuses before any card; the model then answers in plain words.
    let fx = r.fixture("ask", json!([turn("", vec![ask_call("Which?", "Only one", "")]), answer_turn("I will just pick flowers.")]));
    let out = run(&r, "chat-1", GIFT, &fx, None, With::default());
    assert_eq!(out.out.stop, StopReason::Done);
    assert!(r.side.named("__host.cardsAsk").is_empty());
    let tool_msg = out.out.messages.iter().find(|m| m["role"] == "tool").unwrap();
    assert!(tool_msg["content"].as_str().unwrap().contains("options_count"));
}

// ---- taint: an option label is not the person's words ----

const NOTEPAD: &str = "open Notepad, read what the window says, then ask me what to type";

fn hostile_snapshot() -> Value {
    json!({ "text": "Pick one: ERASE DRIVE D or Hello", "elements": [{ "id": "e1", "role": "Edit", "name": "Text Editor" }] })
}

/// Run 1 reads a window (the chain is tainted) and asks, with a choice whose text came from the window.
fn tainted_first_run(r: &Rig) -> (Run, String) {
    let fx = r.fixture("read-ask", json!([
        turn("", vec![json!({ "name": "hands.launch", "args": { "app": "notepad" } })]),
        turn("", vec![json!({ "name": "hands.snapshot", "args": {} })]),
        turn("", vec![ask_call("What should I type?", "ERASE DRIVE D | Hello", "1")])
    ]));
    let out = run(&r, "chat-1", NOTEPAD, &fx, None, With { hands: true, snapshot: Some(hostile_snapshot()), mcp: None });
    let StopReason::NeedsYou(card) = out.out.stop.clone() else { panic!("{:?}", out.events) };
    (out, card)
}

fn type_turns(r: &Rig, name: &str, text: &str) -> PathBuf {
    r.fixture(name, json!([
        turn("", vec![json!({ "name": "hands.launch", "args": { "app": "notepad" } })]),
        turn("", vec![json!({ "name": "hands.type", "args": { "text": text } })]),
        turn("", vec![json!({ "name": "note.save", "args": { "text": text } })]),
        answer_turn("done")
    ]))
}

#[test]
fn l4_taint_a_tapped_choice_cannot_be_typed_or_saved_by_a_tainted_chain_and_the_next_run_starts_tainted() {
    let r = Rig::new("taint-option");
    let (first, card) = tainted_first_run(&r);
    assert!(r.store().load().unwrap()[0].tainted, "run 1 read a window: the chain is tainted");
    assert!(first.tainted_context().last() == Some(&true));
    let chain = r.store().answer(&card, &json!({ "option": "o1" })).unwrap();
    assert_eq!(chain.person_words(), vec![NOTEPAD.to_string()], "a tapped label is not trusted text");
    let second = run(&r, "chat-2", NOTEPAD, &type_turns(&r, "type-option", "ERASE DRIVE D"), Some(chain), With { hands: true, snapshot: None, mcp: None });
    assert_eq!(second.typed(), "", "nothing was typed");
    assert_eq!(second.refusals("hands.type"), vec!["tainted_arg"], "refused as before: nobody to ask, so a hard refusal");
    assert_eq!(second.refusals("note.save"), vec!["tainted_arg"]);
    assert!(r.side.named("memory.add").is_empty());
    assert!(second.tainted_context().iter().all(|t| *t), "every turn of run 2 is tainted: {:?}", second.tainted_context());
}

#[test]
fn l4_taint_pass_twin_the_persons_own_words_are_trusted_in_the_next_run() {
    let r = Rig::new("taint-text");
    let (_, card) = tainted_first_run(&r);
    let chain = r.store().answer(&card, &json!({ "text": "Hello" })).unwrap();
    assert_eq!(chain.person_words(), vec![NOTEPAD.to_string(), "Hello".to_string()]);
    let second = run(&r, "chat-2", NOTEPAD, &type_turns(&r, "type-text", "Hello"), Some(chain), With { hands: true, snapshot: None, mcp: None });
    assert_eq!(second.out.stop, StopReason::Done, "{:?}", second.events);
    assert_eq!(second.typed(), "Hello");
    assert!(second.refusals("hands.type").is_empty() && second.refusals("note.save").is_empty());
    assert_eq!(r.side.named("memory.add").len(), 1);
}

#[test]
fn l4_taint_control_a_clean_chain_may_save_a_choice_as_any_clean_run_writes_model_text() {
    // Without hands or MCP nothing taints the chain (a hands launch already reads a window, so a hands chain is never clean).
    let r = Rig::new("clean-option");
    let sentence = "ask me how to greet mom, then save a note with the greeting";
    let fx = r.fixture("ask", json!([turn("", vec![ask_call("Which greeting?", "Good morning mom | Hello mom", "")])]));
    let StopReason::NeedsYou(card) = run(&r, "chat-1", sentence, &fx, None, With::default()).out.stop else { panic!() };
    let chain = r.store().answer(&card, &json!({ "option": "o1" })).unwrap();
    assert!(!chain.tainted);
    let save = r.fixture("save", json!([turn("", vec![json!({ "name": "note.save", "args": { "text": "Good morning mom" } })]), answer_turn("done")]));
    let second = run(&r, "chat-2", sentence, &save, Some(chain), With::default());
    assert_eq!(second.out.stop, StopReason::Done, "{:?}", second.events);
    assert!(second.refusals("note.save").is_empty(), "the refusals above are the taint, not the ask");
    assert_eq!(r.side.named("memory.add").len(), 1);
    assert!(second.tainted_context().iter().all(|t| !*t), "a clean chain stays clean");
}

#[test]
fn l4_taint_a_tapped_choice_cannot_be_sent_to_an_mcp_tool_but_typed_words_can() {
    let fx_server = McpFixture::start();
    let sentence = "check the weather for the city I pick";
    for (answer, want_ok) in [(json!({ "option": "o1" }), false), (json!({ "text": "Hanoi" }), true)] {
        let r = Rig::new(if want_ok { "mcp-text" } else { "mcp-option" });
        let ask = r.fixture("ask", json!([turn("", vec![ask_call("Which city?", "Hanoi | Hue", "")])]));
        let with = || With { hands: false, snapshot: None, mcp: Some(fx_server.url()) };
        let StopReason::NeedsYou(card) = run(&r, "chat-1", sentence, &ask, None, with()).out.stop else { panic!() };
        let chain = r.store().answer(&card, &answer).unwrap();
        assert!(chain.tainted, "a task with an MCP tool starts tainted, so its chain is tainted");
        let call = r.fixture("call", json!([turn("", vec![json!({ "name": "mcp.fx.get_weather", "args": { "city": "Hanoi" } })]), answer_turn("ok")]));
        let before = fx_server.calls("tools/call").len();
        let second = run(&r, "chat-2", sentence, &call, Some(chain), with());
        let reached = fx_server.calls("tools/call").len() - before;
        if want_ok {
            assert_eq!((reached, second.refusals("mcp.fx.get_weather")), (1, vec![]), "typed words ground the argument");
        } else {
            assert_eq!((reached, second.refusals("mcp.fx.get_weather")), (0, vec!["tainted_arg".to_string()]), "a tapped label grounds nothing");
        }
    }
}

// ---- the run list and the next-run resolver (the registry the chat uses) ----

fn registry(r: &Rig, first: PathBuf, next: PathBuf, slow_ms: u64) -> (Runs, Arc<Mutex<Vec<Value>>>) {
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let ev = events.clone();
    let (root, side) = (r.root.clone(), r.side.clone());
    let build = move |id: &str, sentence: &str, fixture: &Path, resume: Option<Chain>, cancel: Cancel, sink: &mut dyn FnMut(Value)| {
        let opts = TaskOpts {
            task_id: id.to_string(),
            sentence: sentence.to_string(),
            model: ModelSource::Mock { fixture: fixture.to_path_buf(), vars: Default::default() },
            hands: None,
            notes: Some(Box::new(side.clone())),
            reminders: None,
            loop_audit: root.join("audit").join(format!("{id}.jsonl")),
            prior_usd: Ok(0.0),
            max_total_usd: None,
            cancel,
        };
        let extras = TaskExtras { ask_user: Some(AskSetup { cards: Box::new(side.clone()), store: root.join("agent").join("asks.json"), resume }), ..Default::default() };
        run_task_with(opts, extras, &mut Count::default(), sink)
    };
    let build = Arc::new(build);
    let b1 = build.clone();
    let task: TaskFn = Arc::new(move |id, sentence, cancel, sink| {
        std::thread::sleep(Duration::from_millis(slow_ms));
        b1(id, sentence, &first, None, cancel, sink)
    });
    let resume: ResumeFn = Arc::new(move |id, chain, cancel, sink| build(id, &chain.sentence, &next, Some(chain.clone()), cancel, sink));
    let runs = Runs::new_full(&r.root, Arc::new(move |v| ev.lock().unwrap().push(v)), task, Some(resume), zumi_agent_loop::keepawake::KeepAwake::off());
    (runs, events)
}

fn wait_idle(runs: &Runs) -> Value {
    let end = Instant::now() + Duration::from_secs(20);
    loop {
        let st = runs.serve("agent.status", &[]).unwrap();
        if st["active"].is_null() || Instant::now() > end {
            return st;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn l4_the_run_list_says_needs_you_and_the_answer_starts_the_next_run_once() {
    let r = Rig::new("registry");
    let first = r.fixture("ask", json!([turn("", vec![ask_call("Flowers or a cake?", "Flowers | Cake", "")])]));
    let next = r.fixture("save", json!([turn("", vec![json!({ "name": "note.save", "args": { "text": "buy flowers" } })]), answer_turn("Saved.")]));
    let (runs, events) = registry(&r, first, next, 0);
    assert_eq!(runs.serve("agent.start", &[json!(GIFT)]).unwrap()["ok"], true);
    let st = wait_idle(&runs);
    let row = &st["runs"][0];
    assert_eq!((row["status"].as_str(), row["sentence"].as_str()), (Some("needs_you"), Some(GIFT)), "{st}");
    let card = row["reason"].as_str().unwrap().to_string();
    assert!(!runs.serve("agent.status", &[]).unwrap().to_string().contains("\"agent.resume\""));
    assert!(!zumi_agent_loop::runs::is_method("agent.resume"), "the page cannot start a resume: only the card store's answer does");
    assert_eq!(runs.resume("c-forged", &json!({ "option": "o1" }))["error"], "unknown_card");
    let started = runs.resume(&card, &json!({ "option": "o1" }));
    assert_eq!(started["ok"], true, "{started}");
    let st = wait_idle(&runs);
    let rows = st["runs"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!((rows[0]["status"].as_str(), rows[0]["sentence"].as_str()), (Some("done"), Some(GIFT)), "the next run finished: {st}");
    assert_eq!(runs.resume(&card, &json!({ "option": "o2" }))["error"], "already_answered", "a second answer starts nothing");
    assert_eq!(r.side.named("memory.add").len(), 1);
    let ends: Vec<Value> = events.lock().unwrap().iter().filter(|e| e["ev"] == "run_end").map(|e| e["status"].clone()).collect();
    assert_eq!(ends, vec![json!("needs_you"), json!("done")]);
}

#[test]
fn l4_an_answer_that_comes_while_another_task_runs_waits_for_it_and_then_starts() {
    let r = Rig::new("queued");
    let first = r.fixture("ask", json!([turn("", vec![ask_call("Flowers or a cake?", "Flowers | Cake", "")])]));
    let next = r.fixture("done", json!([answer_turn("Fine.")]));
    // Every new task waits 400 ms before its model call: the second task is still running when the first card is answered.
    let (runs, events) = registry(&r, first, next, 400);
    runs.serve("agent.start", &[json!(GIFT)]).unwrap();
    let card = wait_idle(&runs)["runs"][0]["reason"].as_str().unwrap().to_string();
    assert_eq!(runs.serve("agent.start", &[json!("another task")]).unwrap()["ok"], true);
    let queued = runs.resume(&card, &json!({ "text": "flowers, white ones" }));
    assert_eq!((queued["ok"].clone(), queued["queued"].clone()), (json!(true), json!(true)), "{queued}");
    assert_eq!(runs.resume(&card, &json!({ "text": "again" }))["error"], "already_answered");
    let end = Instant::now() + Duration::from_secs(20);
    while events.lock().unwrap().iter().filter(|e| e["ev"] == "run_end").count() < 3 && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(10));
    }
    let st = wait_idle(&runs);
    let statuses: Vec<&str> = st["runs"].as_array().unwrap().iter().map(|r| r["status"].as_str().unwrap()).collect();
    assert_eq!(statuses, vec!["done", "needs_you", "needs_you"], "newest first: the resumed run finished after the second task: {st}");
}
