"""Static checks for one Python file read from stdin. Parses only, never executes."""
import ast
import json
import sys


def main():
    source = sys.stdin.read()
    issues = []

    def add(line, column, severity, message):
        issues.append({"line": line, "column": column, "severity": severity, "message": message})

    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        add(exc.lineno or 1, exc.offset or 1, "error", f"{type(exc).__name__}: {exc.msg}")
        tree = None

    for number, line in enumerate(source.split("\n"), 1):
        indent = line[: len(line) - len(line.lstrip())]
        if "\t" in indent:
            add(number, 1, "warning", "Tab used for indentation (use 4 spaces)")
        if line != line.rstrip():
            add(number, len(line.rstrip()) + 1, "warning", "Trailing whitespace")
        if len(line) > 120:
            add(number, 121, "warning", "Line longer than 120 characters")

    if tree is not None:
        # Indentation that is legal but inconsistent.
        for node in ast.walk(tree):
            body = getattr(node, "body", None)
            if isinstance(node, ast.Module) or not isinstance(body, list):  # lambdas and ternaries too
                continue
            for child in body:
                step = child.col_offset - node.col_offset
                if child.lineno != node.lineno and step % 4:
                    add(child.lineno, 1, "warning", f"Indented by {step} spaces (expected a multiple of 4)")
                    break
        used = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)}
        for node in ast.walk(tree):
            if isinstance(node, (ast.Import, ast.ImportFrom)) and getattr(node, "module", "") != "__future__":
                for alias in node.names:
                    name = (alias.asname or alias.name).split(".")[0]
                    if name != "*" and name not in used:
                        add(node.lineno, node.col_offset + 1, "warning", f"'{name}' is imported but never used")
    json.dump(issues, sys.stdout)


main()
