"""Tiny notebook kernel: one JSON request per line in, one JSON reply per line out."""
import ast
import base64
import contextlib
import io
import json
import os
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
    reply = {"ok": True, "output": "", "result": None, "images": []}
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        try:
            tree = ast.parse(code)
            last = tree.body.pop() if tree.body and isinstance(tree.body[-1], ast.Expr) else None
            exec(compile(tree, "<cell>", "exec"), space)
            if last is not None:
                value = eval(compile(ast.Expression(last.value), "<cell>", "eval"), space)
                if value is not None:
                    reply["result"] = repr(value)[:20000]
            reply["images"] = figures()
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
    for line in requests:
        request = json.loads(line)
        channel.write(json.dumps(execute(request["code"], space)) + "\n")
        channel.flush()


main()
