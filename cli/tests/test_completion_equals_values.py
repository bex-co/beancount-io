"""`--option=value` completes as `--option value` does (w1/684).

bash 4 and later hand a completer `--file=main.bean` as three words, which
made `main.bean` the command, so TAB offered the top-level commands. zsh
completes `--interval=mon` as one word, which the offered `monthly` does not
match. The bash cases are the words readline passes; zsh is driven on a
terminal.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

from tests.test_completion_zsh_first_tab import OWN_FUNCTIONS_ONLY, PROMPT, Home, Zsh, needs_zsh
from tests.test_completion_zsh_first_tab import home as home

BASH = shutil.which("bash")

INTERVAL = "bea report balance-sheet --interval"
CSV = "bea import x.csv --csv"


@pytest.mark.skipif(BASH is None, reason="needs bash")
@pytest.mark.parametrize(
    ("words", "offered"),
    [
        ("bea --file = main.bean report ov", "overview"),
        ("bea --file = main.bean add transaction --flag ''", r"\* !"),
        ("""bea --file = '"my led.bean"' report ov""", "overview"),
        (r"bea --file = 'my\ led.bean' report ov", "overview"),
        (f"{INTERVAL} = mon", "monthly"),
        ("bea --shell = z", "zsh"),
        ("bea --file = main.bean add open Assets : Cash --booking = FI", "FIFO"),
        # The word being completed may be empty: `--interval= ` starts a new one.
        (f"{INTERVAL} =", "daily weekly monthly quarterly yearly fiscal_year fiscal_quarter"),
        (f"{INTERVAL} = ''", ""),
        # The separated forms, and bash 3.2, which passes the word whole.
        (f"{INTERVAL} mon", "monthly"),
        (f"{INTERVAL}=mon", "monthly"),
        ("bea --file=main.bean report ov", "overview"),
        (f"{CSV} date = Date,amount = Amount --dup", "--duplicates"),
        (f"{CSV} = date = Date,amount = Amount --dup", "--duplicates"),
    ],
)
def test_bash_words_split_at_equals(home: Home, words: str, offered: str) -> None:
    script = f"""
eval "$(bea --show-completion --shell bash)"
COMP_WORDS=({words}); COMP_CWORD=$((${{#COMP_WORDS[@]}} - 1))
_bea_completion bea; echo "${{COMPREPLY[*]}}"
"""
    assert BASH is not None
    result = subprocess.run(
        [BASH, "--norc", "--noprofile", "-c", script],
        cwd=home.folder,
        env=home.env,
        capture_output=True,
        text=True,
        stdin=subprocess.DEVNULL,
    )
    assert result.returncode == 0, result.stderr
    assert sorted(result.stdout.split()) == sorted(offered.split()), result.stderr


@needs_zsh
def test_zsh_completes_the_value_after_equals(home: Home) -> None:
    (home.home / ".zshrc").write_text(
        f'{OWN_FUNCTIONS_ONLY}autoload -Uz compinit; compinit -u\neval "$(bea --shell zsh --show-completion)"\n'
    )
    Path(home.folder, "main.bean").touch()
    Path(home.folder, "a=b").mkdir()
    Path(home.folder, "a=b", "deep.bean").touch()
    lines = {
        f"{INTERVAL}=mon": f"{INTERVAL}=monthly",
        f"{INTERVAL} mon": f"{INTERVAL} monthly",
        f'{INTERVAL}="mon': f"{INTERVAL}=monthly",
        "bea --shell=z": "bea --shell=zsh",
        # File names, one with an `=` of its own.
        "bea --file=ma": "bea --file=main.bean",
        "bea --file=a=b/de": "bea --file=a=b/deep.bean",
        r"bea --file=my\ led.bean report ov": "bea --file=my led.bean report overview",
        "bea add open Assets:Cash --booking=FI": "bea add open Assets:Cash --booking=FIFO",
        f"{CSV} date=Date,amount=Amount --dup": f"{CSV} date=Date,amount=Amount --duplicates",
    }
    with Zsh(home) as shell:
        for typed, expected in lines.items():
            shell.type(f"{typed}\t")
            # Read once the completion has ended; prints the words it left.
            shell.type('\x01print -r -- "line:" \x05 :end\n')
            assert shell.wait_for(rf"line: (bea [^\n]*?) *:end\s.*{PROMPT}")[1] == expected
