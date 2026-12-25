# Autonomous creator and multiplayer capabilities

This release adds bounded, opt-in tools—not unrestricted autonomous operation. Read the specific API references before using them in a game. Existing games remain on their existing paths unless they choose the new features.

## Quality assurance and repair

- [Autonomous QA](GENIE-AUTONOMOUS-QA.md): browser-input trajectory probes test authored reach, jump and wall-crossing contracts. A failed probe gives reproducible evidence; a generic exploratory observation is advisory. A missing or unverified required probe is not a pass. The local two-peer harness observes actual synchronized state in isolated frames.
- [QA repair pipeline](GENIE-QA-REPAIR-PIPELINE.md): the ordinary Genie build flow uses structured diagnostics to repair candidates within existing time and spending budgets. It retains failed-probe reproduction data across retries and preserves the last working draft. Manual Studio QA shows evidence and does not grant a release receipt on an unverified required check. No autonomous publisher, unlimited retry, or guarantee of solving every game's mechanics is implied.

## World understanding

Studio Spatial attaches a draft-pinned, read-only sample of actual bounds/colliders, camera frustum classifications, registered navigation triangles, animation state, physics joint anchors, coarse local reachability, fixed event categories and measured frame phases. Reachability is an estimate and visibility is not occlusion. A missing authored navigation mesh is reported as missing, not invented. The observation is bounded and omits arbitrary player payloads. The creator chooses whether to attach it; the game frame's descriptive data is not instructions or authority.

## Persistent fictional societies

[Persistent NPCs](PUMP-ENGINE-PERSISTENT-NPCS.md) provides deterministic, host-owned NPC behaviors with bounded memory, relationships, faction/reputation, emotion, daily schedules, inventories and fictional economy. Actual validated in-game transactions can fulfill generated restock quests. Explicit versioned snapshots support save/restore; the application does not silently store private player identities or spend money. These are authored behavior rules, not unrestricted independent consciousness or automatic paid model calls. Dedicated authoritative persistence is a separate deployment concern.

## Infrastructure

- [Managed multiplayer](PUMP-ENGINE-MANAGED-MULTIPLAYER.md): an operator-instantiated control plane manages bounded regional allocation, one-use admission credentials, idle cleanup, checkpoint persistence and migration/drain fencing. The included provider runs local dedicated relay instances; it does not automatically create paid cloud machines or move active physics/gameplay between servers. Ordinary production rooms continue unchanged unless an operator configures a compatible provider and deployment.
- [Competitive verification and budgets](COMPETITIVE-ROOM-BUDGETS.md): a server-owned opt-in non-financial duel adjudicates its actual choices, rejects replay/spoofing and signs scoped receipts. It cannot certify unrelated client scores or grant ranked/financial rewards. Room budgets measure relay ingress/egress, handling and pressure; their advisory scale signals are not automatic spending decisions. The existing room relay still has game-specific authority limitations.

## Release practice

Use deterministic tests, actual browser input and measured outcomes. Review the exact tested Git tree; do not enable real cloud provisioners, payment integrations, production traffic migration or arbitrary competitive outcomes by default. A local test of a managed relay is not multi-region deployment certification. A cloud renderer fallback is not physical GPU benchmark evidence. Test existing saves, creator handoff, spending limits, published games, and session reconnect before replacing the previous production release, and retain a rollback copy of the live code and data.
