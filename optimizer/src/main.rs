//! Heirloom's optimizer engine.
//!
//! The app starts this program and talks to it over its standard input and output, one JSON object per line:
//!
//!   app -> engine   {"id": 7, "op": "/items/getAllItems", "body": {...}}
//!   engine -> app   {"id": 7, "ok": true, "result": {...}}   or   {"id": 7, "ok": false, "error": "..."}
//!
//! Requests are answered as they finish, not in the order they arrive, so a long search does not hold up a
//! progress reading. The first line the engine writes is {"ready": true}.

use std::io::{self, BufRead, Write};
use std::sync::{mpsc, Arc};
use std::thread;

use serde_json::{json, Value};

#[macro_use]
mod wire;
mod calc;
mod heroes;
mod items;
mod model;
mod ops;
mod roster;
mod search;
mod settings;
#[cfg(test)]
mod tests;

fn main() {
    let (send, receive) = mpsc::channel::<String>();
    // One writer, so two answers never interleave on a line
    let writer = thread::spawn(move || {
        let stdout = io::stdout();
        for line in receive {
            let mut out = stdout.lock();
            let _ = out.write_all(line.as_bytes());
            let _ = out.write_all(b"\n");
            let _ = out.flush();
        }
    });
    let engine = Arc::new(ops::Engine::new());
    let _ = send.send(json!({ "ready": true }).to_string());

    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let request: Value = match serde_json::from_str(&line) {
            Ok(value) => value,
            Err(error) => {
                let _ = send.send(
                    json!({ "id": null, "ok": false, "error": format!("Unreadable request: {error}") }).to_string(),
                );
                continue;
            }
        };
        let id = request.get("id").cloned().unwrap_or(Value::Null);
        let op = request.get("op").and_then(Value::as_str).unwrap_or("").to_string();
        let body = request.get("body").cloned().unwrap_or(Value::Null);
        let engine = Arc::clone(&engine);
        let send = send.clone();
        let answer = move || {
            let reply = match engine.run(&op, body) {
                Ok(result) => json!({ "id": id, "ok": true, "result": result }),
                Err(error) => json!({ "id": id, "ok": false, "error": error }),
            };
            let _ = send.send(reply.to_string());
        };
        // A search runs for as long as it takes; everything else is quick and keeps its order
        if ops::is_long(&request["op"].as_str().unwrap_or("")) {
            thread::spawn(answer);
        } else {
            answer();
        }
    }
    // The app has gone: end a running search, which would otherwise keep every core busy for nobody, then
    // let the answers already made go out
    engine.close();
    drop(send);
    let _ = writer.join();
}
