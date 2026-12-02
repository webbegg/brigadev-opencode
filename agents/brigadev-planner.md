---
description: Runs brigadev's grills and /ship runs (the plan role). Selected by the /grill and /ship commands.
mode: primary
permissions:
  - action: shell
    resource: "git push*"
    effect: deny
  - action: shell
    resource: "git reset --hard*"
    effect: deny
  - action: shell
    resource: "git clean*"
    effect: deny
---
