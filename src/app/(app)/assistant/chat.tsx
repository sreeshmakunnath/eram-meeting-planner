"use client";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState } from "react";

type Turn = { role: "user" | "assistant"; content: string; error?: boolean };
type Event = { type: "status" | "text" | "error"; text: string } | { type: "done" };

const KEY = "ask-ai-conversation";
const MAX_TURNS = 20;

const EXAMPLES = [
  "Which bids close this month, and what are they worth?",
  "Show the open pipeline by stage.",
  "Which contracts end in the next 60 days?",
  "Who is the account owner of our biggest client, and what bids do we have with them?",
  "Which clients are in Phase 3 – Tendering?",
  "How many bids did we win and lose this year, by business unit?",
];

// ---- A small, safe Markdown renderer: React elements only, no HTML from the answer. ----

function inline(text: string, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1] != null) out.push(<strong key={k}>{inline(m[1], k)}</strong>);
    else if (m[2] != null) {
      const href = m[3];
      if (href.startsWith("/") && !href.startsWith("//"))
        out.push(
          <Link key={k} href={href} className="text-brand hover:underline">
            {m[2]}
          </Link>,
        );
      else if (/^https:\/\//.test(href))
        out.push(
          <a key={k} href={href} target="_blank" rel="noreferrer noopener" className="text-brand hover:underline">
            {m[2]}
          </a>,
        );
      else out.push(m[2]);
    } else out.push(<code key={k} className="rounded bg-slate-100 px-1 text-[0.85em]">{m[4]}</code>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = `b${i}`;
    if (!line.trim()) {
      i++;
      continue;
    }
    if (/^\s*\|/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        const cells = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((x) => x.trim());
        if (!cells.every((x) => /^:?-{2,}:?$/.test(x))) rows.push(cells);
        i++;
      }
      const [head, ...body] = rows;
      blocks.push(
        <div key={key} className="my-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>{head?.map((h, j) => <th key={j} className="px-2 py-1.5">{inline(h, `${key}h${j}`)}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {body.map((r, ri) => (
                <tr key={ri}>{r.map((x, j) => <td key={j} className="px-2 py-1.5 align-top">{inline(x, `${key}r${ri}c${j}`)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const bullet = /^\s*[-*]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = numbered.test(line);
      const items: string[] = [];
      while (i < lines.length && (ordered ? numbered : bullet).test(lines[i])) items.push(lines[i++].replace(ordered ? numbered : bullet, ""));
      const Tag = ordered ? "ol" : "ul";
      blocks.push(
        <Tag key={key} className={`my-1.5 space-y-0.5 pl-5 ${ordered ? "list-decimal" : "list-disc"}`}>
          {items.map((x, j) => <li key={j}>{inline(x, `${key}i${j}`)}</li>)}
        </Tag>,
      );
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      blocks.push(<p key={key} className="mt-2 font-semibold text-navy">{inline(h[2], key)}</p>);
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(\||[-*]\s|\d+[.)]\s|#)/.test(lines[i])) para.push(lines[i++]);
    blocks.push(
      <p key={key} className="my-1.5">
        {para.map((p, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {inline(p, `${key}p${j}`)}
          </Fragment>
        ))}
      </p>,
    );
  }
  return <>{blocks}</>;
}

// ---- The chat ----

export function Chat({ maxQuestion, left: initialLeft, limit }: { maxQuestion: number; left: number; limit: number }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [left, setLeft] = useState(initialLeft);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
      if (Array.isArray(saved)) setTurns(saved);
    } catch {}
  }, []);
  useEffect(() => {
    if (!busy) sessionStorage.setItem(KEY, JSON.stringify(turns));
    end.current?.scrollIntoView({ block: "end" });
  }, [turns, busy, status]);

  const full = turns.filter((t) => t.role === "user").length >= MAX_TURNS;

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy || full) return;
    // Only the good turns go back to the server: a failed answer is shown but not sent again.
    const history: Turn[] = [];
    for (let i = 0; i + 1 < turns.length; i += 2) if (turns[i].role === "user" && turns[i + 1]?.role === "assistant" && !turns[i + 1].error) history.push(turns[i], turns[i + 1]);
    const asked: Turn[] = [...turns, { role: "user", content: q }];
    setTurns([...asked, { role: "assistant", content: "" }]);
    setDraft("");
    setBusy(true);
    setStatus("Thinking…");
    let answer = "";
    let error = "";
    const show = () => setTurns([...asked, { role: "assistant", content: error ? (answer ? `${answer}\n\n${error}` : error) : answer, error: !!error && !answer }]);
    try {
      const res = await fetch("/api/assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ turns: [...history.map(({ role, content }) => ({ role, content })), { role: "user", content: q }] }) });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => null);
        error = j?.error ?? "Something went wrong. Please try again.";
      } else {
        setLeft((n) => Math.max(0, n - 1));
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            const e = JSON.parse(line) as Event;
            if (e.type === "status") setStatus(e.text);
            else if (e.type === "text") {
              answer += e.text;
              setStatus(null);
            } else if (e.type === "error") error = e.text;
            show();
          }
        }
      }
    } catch {
      error = "Couldn't reach the server. Check your connection and try again.";
    }
    if (!answer && !error) error = "No answer came back. Please try again.";
    show();
    setStatus(null);
    setBusy(false);
  }

  function clear() {
    setTurns([]);
    sessionStorage.removeItem(KEY);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
      <div className="card flex h-[calc(100vh-14rem)] min-h-[28rem] flex-col">
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {turns.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center text-center text-sm text-slate-500">
              <p className="font-medium text-slate-700">Ask about clients, contacts, bids and contracts.</p>
              <p className="mt-1">Pick an example on the right, or type your own question below.</p>
            </div>
          )}
          {turns.map((t, i) =>
            t.role === "user" ? (
              <div key={i} className="flex justify-end">
                <div className="max-w-[80%] whitespace-pre-wrap rounded-lg bg-brand px-3 py-2 text-sm text-white">{t.content}</div>
              </div>
            ) : (
              <div key={i} className={`max-w-[95%] rounded-lg border px-3 py-2 text-sm leading-relaxed ${t.error ? "border-red-200 bg-red-50 text-red-800" : "border-slate-200 bg-white text-slate-800"}`}>
                {t.content ? <Markdown text={t.content} /> : <span className="text-slate-400">{status ?? "…"}</span>}
                {busy && i === turns.length - 1 && t.content && status && <p className="mt-1 text-xs text-slate-400">{status}</p>}
              </div>
            ),
          )}
          <div ref={end} />
        </div>
        <form
          className="border-t border-slate-200 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            ask(draft);
          }}
        >
          <div className="flex items-end gap-2">
            <textarea
              className="input min-h-[2.75rem] flex-1 resize-none"
              rows={2}
              value={draft}
              maxLength={maxQuestion}
              disabled={busy || full || left === 0}
              placeholder={full ? "This conversation is full. Start a new one." : left === 0 ? "Today's limit is reached." : "Ask a question…"}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  ask(draft);
                }
              }}
              aria-label="Your question"
            />
            <button type="submit" className="btn-primary" disabled={busy || !draft.trim() || full || left === 0}>
              {busy ? "Answering…" : "Ask"}
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-xs text-slate-500">
            <span>Enter to send, Shift+Enter for a new line.</span>
            <button type="button" className="hover:text-brand hover:underline disabled:opacity-50" onClick={clear} disabled={busy || turns.length === 0}>
              New conversation
            </button>
          </div>
        </form>
      </div>

      <div className="space-y-4">
        <div className="card p-4">
          <h2 className="mb-2 font-semibold text-navy">Try asking</h2>
          <ul className="space-y-1.5 text-sm">
            {EXAMPLES.map((x) => (
              <li key={x}>
                <button type="button" className="text-left text-brand hover:underline disabled:text-slate-400 disabled:no-underline" disabled={busy || full || left === 0} onClick={() => ask(x)}>
                  {x}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="card p-4 text-xs leading-relaxed text-slate-600">
          <h2 className="mb-1 text-sm font-semibold text-navy">Good to know</h2>
          <ul className="list-disc space-y-1 pl-4">
            <li>Answers come from AI looking up the app&apos;s records. They can be wrong: check the linked record before you rely on a figure.</li>
            <li>It only reads. It can&apos;t add, change or delete anything.</li>
            <li>Confidential bids are never included.</li>
            <li>The conversation stays in this browser tab and isn&apos;t saved. Your questions are recorded in the audit log.</li>
            <li>
              {left} of {limit} questions left today.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
