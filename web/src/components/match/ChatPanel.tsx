import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router";
import type { ChatMessage } from "../../api/types";
import type { useChat } from "../../live/useChat";
import { ErrorBanner, SkeletonRows } from "../Status";

const MAX_LENGTH = 500;
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Is the page scrolled to (near) the bottom? New messages only follow a reader who is there. */
const atBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 48;

function Message({ message, mine }: { message: ChatMessage; mine: boolean }) {
  return (
    <li className={mine ? "kb-chat__msg kb-chat__msg--me" : "kb-chat__msg"}>
      <p className="kb-chat__meta">
        <span className="kb-chat__author">{mine ? "You" : message.name}</span>
        <time className="kb-chat__time" dateTime={message.createdAt}>
          {time(message.createdAt)}
        </time>
      </p>
      <p>{message.text}</p>
    </li>
  );
}

/** Seconds left until `until`, ticking once a second; 0 when it has passed. */
function useCountdown(until: number | null, now: () => number) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - now()) / 1000));
}

/** Fan chat with the composer pinned at the bottom (design system: Chat). */
export function ChatPanel({
  chat,
  userId,
  now = Date.now,
}: {
  chat: ReturnType<typeof useChat>;
  userId: string | null;
  now?: () => number;
}) {
  const location = useLocation();
  const [text, setText] = useState("");
  const { messages, sendError } = chat;
  const waitSeconds = useCountdown(sendError?.kind === "rate" ? sendError.until : null, now);
  const rateLimited = sendError?.kind === "rate" && waitSeconds > 0;

  // Follow new messages only if the reader was already at the bottom.
  const follow = useRef(true);
  useEffect(() => {
    const onScroll = () => (follow.current = atBottom());
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || chat.sending || rateLimited) return;
    // On any refusal the text stays, so the fan can wait or edit it.
    if (await chat.send(text)) {
      setText("");
      follow.current = true;
    }
  }

  const left = MAX_LENGTH - text.length;
  const errorText =
    sendError?.kind === "rate"
      ? waitSeconds > 0
        ? `${sendError.message} Try again in ${waitSeconds} ${waitSeconds === 1 ? "second" : "seconds"}.`
        : null
      : (sendError?.message ?? null);

  // Keep a reader at the bottom when a message arrives, and when the pinned composer grows
  // (an error or the character count), which would otherwise cover the newest message.
  const composerTall = errorText !== null || left <= 50;
  useLayoutEffect(() => {
    if (follow.current) window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [messages.length, composerTall]);

  return (
    <section aria-label="Fan chat" className="chat">
      {chat.loadFailed && <ErrorBanner message="Couldn't load earlier messages." onRetry={chat.retryLoad} />}
      {chat.loading && messages.length === 0 && <SkeletonRows label="Loading chat" rows={3} />}
      {!chat.loading && messages.length === 0 && !chat.loadFailed && (
        <div className="kb-empty">
          <h2 className="kb-heading">No messages yet</h2>
          <p className="kb-empty__text">Say something to start the chat for this match.</p>
        </div>
      )}
      {messages.length > 0 && (
        // role="log": screen readers read new messages politely; it exists only while the tab is open.
        <ol className="kb-chat__list" role="log" aria-label="Messages">
          {messages.map((m) => (
            <Message key={m.id} message={m} mine={m.userId === userId} />
          ))}
        </ol>
      )}

      {userId === null ? (
        <div className="kb-composer">
          <Link className="kb-button kb-button--primary kb-button--block" to="/login" state={{ from: location.pathname }}>
            Log in to chat
          </Link>
        </div>
      ) : (
        <form className="kb-composer" onSubmit={onSubmit}>
          {errorText && (
            <p className="kb-composer__error" role="alert">
              {errorText}
            </p>
          )}
          <div className="kb-composer__row">
            <label className="kb-sr-only" htmlFor="chat-input">
              Message
            </label>
            <input
              className="kb-field__input"
              id="chat-input"
              type="text"
              maxLength={MAX_LENGTH}
              placeholder="Say something about the match"
              autoComplete="off"
              value={text}
              aria-describedby={left <= 50 ? "chat-left" : undefined}
              onChange={(e) => {
                setText(e.target.value);
                if (sendError && sendError.kind !== "rate") chat.clearError();
              }}
            />
            <button className="kb-button kb-button--primary" type="submit" disabled={chat.sending || rateLimited || !text.trim()}>
              Send
            </button>
          </div>
          {left <= 50 && (
            <p className="kb-predict__note" id="chat-left">
              {left} {left === 1 ? "character" : "characters"} left
            </p>
          )}
        </form>
      )}
    </section>
  );
}
