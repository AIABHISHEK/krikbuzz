import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router";
import type { ChatMessage } from "../../api/types";
import { useCountdown } from "../../hooks/useCountdown";
import type { useChat } from "../../live/useChat";
import { ErrorBanner, SkeletonRows } from "../Status";

const MAX_LENGTH = 500;
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/**
 * Is the reader scrolled to (near) the bottom? New messages only follow a reader who is
 * there. The page scrolls on phones; in the desktop side column the message box does.
 */
const atBottom = (box: HTMLElement | null) =>
  box
    ? box.clientHeight + box.scrollTop >= box.scrollHeight - 48
    : window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 48;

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

/** Fan chat with the composer pinned at the bottom (design system: Chat). */
export function ChatPanel({
  chat,
  userId,
  contained = false,
  now = Date.now,
}: {
  chat: ReturnType<typeof useChat>;
  userId: string | null;
  /** In a column of fixed height: messages scroll in their own box above the composer. */
  contained?: boolean;
  now?: () => number;
}) {
  const location = useLocation();
  const [text, setText] = useState("");
  const { messages, sendError } = chat;
  const waitSeconds = useCountdown(sendError?.kind === "rate" ? sendError.until : null, now);
  const rateLimited = sendError?.kind === "rate" && waitSeconds > 0;

  // Follow new messages only if the reader was already at the bottom.
  const follow = useRef(true);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroller = contained ? box.current : null;
    const onScroll = () => (follow.current = atBottom(scroller));
    const target = scroller ?? window;
    target.addEventListener("scroll", onScroll, { passive: true });
    return () => target.removeEventListener("scroll", onScroll);
  }, [contained]);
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
    if (!follow.current) return;
    if (contained) box.current?.scrollTo?.({ top: box.current.scrollHeight });
    else window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [messages.length, composerTall, contained]);

  return (
    <section aria-label="Fan chat" className={contained ? "chat chat--contained" : "chat"}>
      {/* In the side column this box scrolls on its own, so keyboard users can focus it to scroll. */}
      <div
        className="chat__messages"
        ref={box}
        {...(contained ? { tabIndex: 0, role: "region", "aria-label": "Chat messages" } : {})}
      >
        {chat.loadFailed && <ErrorBanner message="Couldn't load earlier messages." onRetry={chat.retryLoad} />}
        {chat.loading && messages.length === 0 && <SkeletonRows label="Loading chat" rows={3} />}
        {!chat.loading && messages.length === 0 && !chat.loadFailed && (
          <div className="kb-empty">
            <h2 className="kb-heading">No messages yet</h2>
            <p className="kb-empty__text">Say something to start the chat for this match.</p>
          </div>
        )}
        {messages.length > 0 && (
          // role="log" on a wrapper, so the list keeps its list role: screen readers read new
          // messages politely, and the log exists only while chat is on screen.
          <div role="log" aria-label="Messages">
            <ol className="kb-chat__list">
              {messages.map((m) => (
                <Message key={m.id} message={m} mine={m.userId === userId} />
              ))}
            </ol>
          </div>
        )}
      </div>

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
