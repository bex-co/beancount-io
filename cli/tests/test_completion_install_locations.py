"""`--install-completion` writes the files the shell reads (w1/683).

Typer's installer builds every path from the home folder, so with `ZDOTDIR` or
`XDG_CONFIG_HOME` set bea reported success for files zsh and fish never open.
Every test has a home of its own. fish itself is not run.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

from tests.test_completion_zsh_first_tab import OWN_FUNCTIONS_ONLY, Home, Zsh, needs_zsh
from tests.test_completion_zsh_first_tab import home as home

LOAD = "fpath+=~/.zfunc; autoload -Uz compinit; compinit"
MENU = "zstyle ':completion:*' menu select"


def _install(home: Home, shell: str) -> str:
    return home.bea("--shell", shell, "--install-completion")


def _refused(home: Home) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [str(home.folder / "bin" / "bea"), "--shell", "zsh", "--install-completion"],
        capture_output=True,
        text=True,
        env=home.env,
        cwd=home.folder,
        stdin=subprocess.DEVNULL,
    )


@needs_zsh
def test_zsh_with_zdotdir_completes_after_installing(home: Home) -> None:
    zdotdir = home.folder / "zd"
    zdotdir.mkdir()
    (zdotdir / ".zshrc").write_text(f"{OWN_FUNCTIONS_ONLY}autoload -Uz compinit; compinit -u\n")
    home.env["ZDOTDIR"] = str(zdotdir)

    assert f"zsh completion installed in {home.installed}" in _install(home, "zsh")

    assert LOAD in (zdotdir / ".zshrc").read_text().splitlines()
    assert not (home.home / ".zshrc").exists()
    with Zsh(home) as shell:
        assert shell.after_one_tab() == "bea report"


def test_zsh_without_zdotdir_uses_the_home_folder(home: Home) -> None:
    _install(home, "zsh")

    written = (home.home / ".zshrc").read_text()
    assert written == f"{LOAD}\n\n{MENU}\n"

    _install(home, "zsh")
    assert (home.home / ".zshrc").read_text() == written


def test_a_missing_zdotdir_is_created(home: Home) -> None:
    home.env["ZDOTDIR"] = str(home.folder / "dot files" / "zsh")
    _install(home, "zsh")
    assert LOAD in (home.folder / "dot files" / "zsh" / ".zshrc").read_text()


def test_zshrc_is_only_appended_to(home: Home) -> None:
    dotfiles = home.folder / "dotfiles"
    dotfiles.mkdir()
    kept = dotfiles / "zshrc"
    # Leading blank lines, a Latin-1 byte, a line switched off by the user, and
    # no newline at the end.
    original = b"\n\n# caf\xe9\n# " + LOAD.encode() + b"\nalias ll='ls -l'"
    kept.write_bytes(original)
    kept.chmod(0o600)
    link = home.home / ".zshrc"
    link.symlink_to(kept)

    _install(home, "zsh")

    assert link.is_symlink()
    assert kept.stat().st_mode & 0o777 == 0o600
    written = kept.read_bytes()
    assert written == original + f"\n\n{LOAD}\n\n{MENU}\n".encode()

    _install(home, "zsh")
    assert kept.read_bytes() == written


def test_the_users_own_zstyle_is_left_alone(home: Home) -> None:
    own = "zstyle ':completion:*' menu no\n"
    (home.home / ".zshrc").write_text(own)
    _install(home, "zsh")
    assert (home.home / ".zshrc").read_text() == f"{own}\n{LOAD}\n"


@pytest.mark.skipif(os.geteuid() == 0, reason="root can write a read-only file")
def test_a_read_only_zshrc_fails_with_the_line_to_add(home: Home) -> None:
    zshrc = home.home / ".zshrc"
    zshrc.write_text("alias ll='ls -l'\n")
    zshrc.chmod(0o400)

    refused = _refused(home)
    assert refused.returncode == 1
    assert "installed in" not in refused.stdout
    assert str(zshrc) in refused.stderr
    assert LOAD in refused.stderr

    # Once the user has added that line, completion loads; the style is optional.
    zshrc.chmod(0o600)
    zshrc.write_text(f"{LOAD}\n")
    zshrc.chmod(0o400)
    _install(home, "zsh")


def test_a_relative_zdotdir_is_refused_before_writing(home: Home) -> None:
    home.env["ZDOTDIR"] = "zd"
    refused = _refused(home)
    assert refused.returncode == 2
    assert "ZDOTDIR" in refused.stderr
    assert not home.installed.exists()
    assert not (home.folder / "zd").exists()


@pytest.mark.parametrize("value", [None, "", "relative"])
def test_fish_without_a_usable_config_home_uses_dot_config(home: Home, value: str | None) -> None:
    if value is not None:
        home.env["XDG_CONFIG_HOME"] = value
    script = home.home / ".config" / "fish" / "completions" / "bea.fish"

    assert f"fish completion installed in {script}" in _install(home, "fish")

    assert script.read_text() == home.bea("--shell", "fish", "--show-completion")
    assert not (home.folder / "relative").exists()


def test_fish_follows_xdg_config_home(home: Home) -> None:
    config: Path = home.folder / "xc"
    home.env["XDG_CONFIG_HOME"] = str(config)
    script = config / "fish" / "completions" / "bea.fish"

    assert f"fish completion installed in {script}" in _install(home, "fish")

    assert "complete --command bea" in script.read_text()
    assert not (home.home / ".config").exists()
