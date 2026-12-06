"""Minimal client for the OpenAI-compatible endpoint (standard library only)."""
import json
import os
import urllib.request

ENDPOINT = os.environ.get("AIDE_LLM_ENDPOINT", "http://127.0.0.1:11434/v1")
MODEL = os.environ.get("AIDE_LLM_MODEL", "llama3.1:8b-instruct-q4_K_M")


def complete(messages: list) -> str:
    body = json.dumps({"model": MODEL, "messages": messages, "temperature": 0.1}).encode()
    headers = {"Content-Type": "application/json"}
    if os.environ.get("AIDE_LLM_API_KEY"):
        headers["Authorization"] = "Bearer " + os.environ["AIDE_LLM_API_KEY"]
    request = urllib.request.Request(ENDPOINT + "/chat/completions", data=body, headers=headers)
    with urllib.request.urlopen(request, timeout=25) as response:
        return json.load(response)["choices"][0]["message"]["content"]
