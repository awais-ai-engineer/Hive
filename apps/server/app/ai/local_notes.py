"""Offline extractive meeting summarizer. No provider, credentials or network access."""

import re
from collections import Counter, defaultdict

# TextRank on a sparse sentence/term graph avoids a quadratic similarity matrix.
_STOP = {
    "a",
    "an",
    "and",
    "are",
    "as",
    "at",
    "be",
    "been",
    "by",
    "can",
    "for",
    "from",
    "have",
    "i",
    "in",
    "is",
    "it",
    "of",
    "on",
    "or",
    "our",
    "so",
    "that",
    "the",
    "this",
    "to",
    "we",
    "will",
    "with",
    "you",
    "yeah",
    "yes",
    "ok",
    "okay",
    "um",
    "uh",
    "right",
    "hai",
    "hain",
    "main",
    "ka",
    "ki",
    "ke",
    "ko",
    "aur",
    "mein",
    "hum",
    "ha",
    "ہے",
    "ہیں",
    "میں",
    "کے",
    "کی",
    "کا",
    "کو",
    "اور",
    "ہم",
}
_QUESTION = re.compile(r"^(?:who|what|when|where|why|how|can we|kya|kab|kaise|کیا|کب)\b")
_ACTION = re.compile(
    r"\b(?:i['’]ll|we['’]ll|will (?:send|deliver|prepare|share|update|check|review|fix|finish|draft|follow|call|write|test|confirm|handle|schedule|create|deploy)"
    r"|please|action item|assigned to|i will|can you|could you|karunga|karungi|karega|karegi|bhejunga|kar dena|کروں گا|کریں گے|بھیجوں گا)\b"
)
_DECISION = re.compile(
    r"\b(?:decided|agreed|agrees on|approved|confirmed|decision|finalized|we chose|"
    r"(?:launch|release|ship) (?:on|moves to|is)|tay hua|final hai|faisla|فیصلہ|طے ہوا)\b"
)


def _section(text):
    text = text.casefold()
    if _ACTION.search(text):
        return "actions"
    if text.endswith(("?", "؟")) or _QUESTION.search(text):
        return "questions"
    if _DECISION.search(text):
        return "decisions"
    return "points"


def summarize(utterances):
    """Return ranked excerpts and original utterance indices for attribution."""
    sentences = []
    terms = []
    seen = set()
    for index, raw in enumerate(utterances):
        for phrase in re.split(r"(?<=[.!?۔؟])\s+|[\r\n]+", raw):
            text = " ".join(phrase.split())
            words = re.findall(r"\w+", text.casefold())
            key = tuple(words)
            tokens = set(words) - _STOP
            if len(words) < 2 or not tokens or key in seen:
                continue
            seen.add(key)
            sentences.append((index, text if len(text) <= 360 else text[:357] + "…"))
            terms.append(tokens)

    out = {"points": [], "decisions": [], "actions": [], "questions": []}
    if not sentences:
        return out
    degree = Counter(word for tokens in terms for word in tokens)
    rank = [1.0] * len(terms)
    for _ in range(16):
        weights = defaultdict(float)
        for score, tokens in zip(rank, terms, strict=True):
            for word in tokens:
                weights[word] += score / len(tokens)
        rank = [0.15 + 0.85 * sum(weights[w] / degree[w] for w in tokens) for tokens in terms]

    chosen = []
    for i in sorted(range(len(rank)), key=lambda i: -rank[i]):
        index, text = sentences[i]
        group = _section(text)
        if len(out[group]) >= (4 if group == "points" else 6):
            continue
        if any(len(terms[i] & terms[j]) / len(terms[i] | terms[j]) > 0.83 for j in chosen):
            continue
        chosen.append(i)
        out[group].append((index, text))
    for items in out.values():
        items.sort(key=lambda item: item[0])
    return out
