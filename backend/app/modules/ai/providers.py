"""Clients for the language model behind AI Insights.

- ``OllamaClient`` talks to a local Ollama server: nothing leaves the machine.
- ``GroqClient`` talks to Groq's hosted API (OpenAI-compatible): the user's figures are sent
  to Groq to answer.

By default the local setup runs llama3 and the hosted site runs gpt-oss-20b on Groq.
``get_client`` picks one from configuration.
"""

import json
from collections.abc import Iterator

import httpx

from app.core import config


class AiUnavailable(Exception):
    """The model can't be reached, isn't set up, or refused the request."""

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


SLOW = "The AI took too long to answer. Try again."


def _reasoning_model(model: str) -> bool:
    return "gpt-oss" in model


class OllamaClient:
    provider = "ollama"
    local = True
    compact = False  # no token limits locally: send the full two years of figures
    history = 12

    def __init__(self, url: str | None = None, model: str | None = None):
        self.url = (url or config.OLLAMA_URL).rstrip("/")
        self.model = model or config.OLLAMA_MODEL

    def _offline(self):
        return AiUnavailable(
            "The local AI model isn't reachable. Start Ollama and make sure the "
            f"{self.model} model is installed with `ollama pull {self.model}`."
        )

    def resolve_model(self) -> str:
        """The installed model name to use: the configured one, matched with or without a tag."""
        try:
            response = httpx.get(self.url + "/api/tags", timeout=httpx.Timeout(4.0))
            response.raise_for_status()
        except httpx.HTTPError:
            raise self._offline() from None
        names = [m.get("name", "") for m in response.json().get("models", [])]
        wanted = self.model if ":" in self.model else self.model + ":latest"
        for name in names:
            if name in (self.model, wanted):
                return name
        raise AiUnavailable(
            f"Ollama is running, but the {self.model} model isn't installed. "
            f"Run `ollama pull {self.model}`."
        )

    def _body(self, model, messages, stream, json_mode, temperature):
        body = {
            "model": model,
            "messages": messages,
            "stream": stream,
            "options": {"num_ctx": config.OLLAMA_NUM_CTX, "temperature": temperature},
            "keep_alive": "15m",
        }
        if _reasoning_model(model):
            body["think"] = "low"  # brief reasoning: faster answers, figures are precomputed
        if json_mode:
            body["format"] = "json"
        return body

    def _timeout(self):
        return httpx.Timeout(config.AI_TIMEOUT_SECONDS, connect=3.0)

    def chat(self, model, messages, *, json_mode=False, temperature=0.2) -> str:
        try:
            response = httpx.post(
                self.url + "/api/chat",
                json=self._body(model, messages, False, json_mode, temperature),
                timeout=self._timeout(),
            )
            response.raise_for_status()
        except httpx.TimeoutException:
            raise AiUnavailable(SLOW) from None
        except httpx.HTTPError:
            raise self._offline() from None
        return response.json().get("message", {}).get("content", "")

    def stream(self, model, messages, *, temperature=0.2) -> Iterator[str]:
        """Yield the reply in pieces as the model writes it (reasoning is not included)."""
        try:
            with httpx.stream(
                "POST",
                self.url + "/api/chat",
                json=self._body(model, messages, True, False, temperature),
                timeout=self._timeout(),
            ) as response:
                response.raise_for_status()
                for line in response.iter_lines():
                    if not line:
                        continue
                    part = json.loads(line)
                    if part.get("error"):
                        raise AiUnavailable(str(part["error"]))
                    piece = part.get("message", {}).get("content", "")
                    if piece:
                        yield piece
                    if part.get("done"):
                        return
        except httpx.TimeoutException:
            raise AiUnavailable(SLOW) from None
        except httpx.HTTPError:
            raise self._offline() from None


class GroqClient:
    provider = "groq"
    local = False
    # The free plan allows a few thousand tokens a minute, so send a year of figures, not two.
    compact = True
    history = 6
    URL = "https://api.groq.com/openai/v1/chat/completions"

    def __init__(self, api_key: str | None = None, model: str | None = None):
        self.api_key = api_key if api_key is not None else config.GROQ_API_KEY
        self.model = model or config.GROQ_MODEL

    def resolve_model(self) -> str:
        # Checked without a request: every call to Groq counts against the daily quota.
        if not self.api_key:
            raise AiUnavailable("AI Insights need a Groq API key. Set GROQ_API_KEY on the server.")
        return self.model

    def _body(self, model, messages, stream, json_mode, temperature):
        body = {
            "model": model,
            "messages": messages,
            "stream": stream,
            "temperature": temperature,
            "max_completion_tokens": 1500,
        }
        if _reasoning_model(model):
            body["reasoning_effort"] = "low"
            body["include_reasoning"] = False
        if json_mode:
            body["response_format"] = {"type": "json_object"}
        return body

    def _headers(self):
        return {"Authorization": f"Bearer {self.api_key}"}

    def _timeout(self):
        return httpx.Timeout(config.AI_TIMEOUT_SECONDS, connect=5.0)

    @staticmethod
    def _error(response: httpx.Response) -> AiUnavailable:
        if response.status_code == 401:
            return AiUnavailable("Groq rejected the API key. Check GROQ_API_KEY on the server.")
        if response.status_code == 429:
            wait = response.headers.get("retry-after")
            when = f"in {round(float(wait))} seconds" if wait else "in a minute"
            return AiUnavailable(f"The free AI limit was reached for now. Try again {when}.")
        if response.status_code == 413:
            return AiUnavailable(
                "That was too much to send to the AI at once. Try a shorter question."
            )
        return AiUnavailable("The hosted AI couldn't answer right now. Try again shortly.")

    def chat(self, model, messages, *, json_mode=False, temperature=0.2) -> str:
        try:
            response = httpx.post(
                self.URL,
                json=self._body(model, messages, False, json_mode, temperature),
                headers=self._headers(),
                timeout=self._timeout(),
            )
        except httpx.TimeoutException:
            raise AiUnavailable(SLOW) from None
        except httpx.HTTPError:
            raise AiUnavailable("Couldn't reach the hosted AI. Try again shortly.") from None
        if response.status_code >= 400:
            raise self._error(response)
        choices = response.json().get("choices") or [{}]
        return choices[0].get("message", {}).get("content") or ""

    def stream(self, model, messages, *, temperature=0.2) -> Iterator[str]:
        """Yield the reply in pieces from Groq's server-sent events."""
        try:
            with httpx.stream(
                "POST",
                self.URL,
                json=self._body(model, messages, True, False, temperature),
                headers=self._headers(),
                timeout=self._timeout(),
            ) as response:
                if response.status_code >= 400:
                    response.read()
                    raise self._error(response)
                for line in response.iter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        return
                    part = json.loads(data)
                    if part.get("error"):
                        raise AiUnavailable("The hosted AI stopped answering. Try again.")
                    for choice in part.get("choices", []):
                        piece = (choice.get("delta") or {}).get("content")
                        if piece:
                            yield piece
        except httpx.TimeoutException:
            raise AiUnavailable(SLOW) from None
        except httpx.HTTPError:
            raise AiUnavailable("Couldn't reach the hosted AI. Try again shortly.") from None


def get_client():
    """The configured provider: Groq when AI_PROVIDER=groq, otherwise local Ollama."""
    return GroqClient() if config.AI_PROVIDER == "groq" else OllamaClient()
