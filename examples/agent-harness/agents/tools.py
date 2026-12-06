"""Tools the loop may call. Keep them small and read-only unless approved."""
import datetime
import pathlib

SKILLS = pathlib.Path(__file__).parent.parent / "skills"


def today(_: str) -> str:
    return datetime.date.today().isoformat()


def read_skill(name: str) -> str:
    path = SKILLS / (pathlib.Path(name).name + ".md")
    return path.read_text() if path.exists() else "unknown skill"


TOOLS = {"today": today, "read_skill": read_skill}


def run_tool(name: str, argument: str) -> str:
    return TOOLS[name](argument) if name in TOOLS else "unknown tool"
