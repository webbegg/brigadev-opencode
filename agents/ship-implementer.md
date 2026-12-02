---
description: Builds one ship ticket test-first in its own git worktree, commits, and reports back. Launched by the ship skill.
mode: subagent
permissions:
  - action: question
    resource: "*"
    effect: deny
  - action: subagent
    resource: "*"
    effect: deny
  - action: shell
    resource: "git push*"
    effect: deny
  - action: shell
    resource: "git reset --hard*"
    effect: deny
  - action: shell
    resource: "git clean*"
    effect: deny
  - action: shell
    resource: "git checkout -- *"
    effect: deny
---
