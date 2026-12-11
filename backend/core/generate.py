from dotenv import load_dotenv
from groq import Groq
import os
import threading

from .prompt_builder import SYSTEM_PROMPT

load_dotenv()

MAX_HISTORY_TOKENS = 4000
ALLOWED_HISTORY_ROLES = {"user", "assistant"}

LLM_MODEL_NAME = os.getenv("LLM") or "openai/gpt-oss-20b"

_client = None
_client_lock = threading.Lock()


def get_client() -> Groq:
    """Creates the Groq client on first use and reuses it."""
    global _client
    if _client is None:
        with _client_lock:
            if _client is None:
                _client = Groq(api_key=os.getenv("GROQ_API_KEY"))
    return _client


def _trim_history(history: list[dict]) -> list[dict]:
    """Keeps the most recent valid user/assistant messages that fit within MAX_HISTORY_TOKENS (~4 chars/token)."""
    trimmed = []
    total = 0
    for msg in reversed(history):
        if not isinstance(msg, dict):
            continue
        role = msg.get("role")
        content = msg.get("content")
        if role not in ALLOWED_HISTORY_ROLES or not isinstance(content, str):
            continue
        msg_tokens = max(1, len(content) // 4)
        if total + msg_tokens > MAX_HISTORY_TOKENS:
            break
        trimmed.append({"role": role, "content": content})
        total += msg_tokens
    return list(reversed(trimmed))


def stream_response(prompt: str, history: list[dict] | None = None):
    """Streams tokens from Groq LLM one-by-one as they are generated."""

    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    if history:
        messages.extend(_trim_history(history))
    messages.append({"role": "user", "content": prompt})

    model_name = os.getenv("LLM") or LLM_MODEL_NAME or "openai/gpt-oss-20b"
    stream = get_client().chat.completions.create(
        model=model_name,
        messages=messages,
        max_tokens=4000,
        temperature=0.3,
        stream=True,
    )

    for chunk in stream:
        choices = getattr(chunk, "choices", None)
        if not choices:
            continue
        delta = getattr(choices[0], "delta", None)
        token = (getattr(delta, "content", None) or "") if delta is not None else ""
        if token:
            yield token
