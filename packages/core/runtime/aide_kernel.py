"""Tiny notebook kernel: one JSON request per line in, one JSON reply per line out."""
import ast
import base64
import contextlib
import io
import json
import os
import signal
import sys
import traceback


def figures():
    plt = sys.modules.get("matplotlib.pyplot")
    images = []
    if plt:
        for number in plt.get_fignums():
            buffer = io.BytesIO()
            plt.figure(number).savefig(buffer, format="png", bbox_inches="tight")
            images.append(base64.b64encode(buffer.getvalue()).decode())
        plt.close("all")
    return images


def execute(code, space):
    out = io.StringIO()
    reply = {"ok": True, "output": "", "result": None, "html": None, "images": []}
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        try:
            tree = ast.parse(code)
            last = tree.body.pop() if tree.body and isinstance(tree.body[-1], ast.Expr) else None
            exec(compile(tree, "<cell>", "exec"), space)
            if last is not None:
                value = eval(compile(ast.Expression(last.value), "<cell>", "eval"), space)
                if value is not None:
                    reply["result"] = repr(value)[:20000]
                    repr_html = getattr(value, "_repr_html_", None)
                    if callable(repr_html):
                        try:
                            raw_html = repr_html()
                            if isinstance(raw_html, str) and raw_html.strip():
                                reply["html"] = raw_html[:100000]
                        except Exception:
                            pass
            reply["images"] = figures()
        except KeyboardInterrupt:
            reply["ok"] = False
            reply["interrupted"] = True
            reply["error"] = "KeyboardInterrupt: cell execution interrupted (kernel state preserved)"
        except BaseException:  # keep the kernel alive after sys.exit or Ctrl-C in a cell
            reply["ok"] = False
            kind, value, tb = sys.exc_info()
            reply["error"] = "".join(traceback.format_exception(kind, value, tb.tb_next))
    reply["output"] = out.getvalue()[-100000:]
    return reply


def main():
    os.environ.setdefault("MPLBACKEND", "Agg")
    sys.dont_write_bytecode = True
    sys.path.insert(0, os.getcwd())
    channel, requests = sys.stdout, sys.stdin
    sys.stdin = io.StringIO()  # input() in a cell must not eat the protocol
    space = {"__name__": "__main__"}
    running = {"active": False}

    def handle_sigint(_signum, _frame):
        if running["active"]:
            raise KeyboardInterrupt()

    signal.signal(signal.SIGINT, handle_sigint)

    while True:
        try:
            line = requests.readline()
        except KeyboardInterrupt:
            continue
        if not line:
            break
        request = json.loads(line)
        running["active"] = True
        try:
            reply = execute(request["code"], space)
        finally:
            running["active"] = False
        channel.write(json.dumps(reply) + "\n")
        channel.flush()


main()
