# Offline engineering reference snapshot

This directory contains a **text-only, attributed adaptation of Blueprint Bin's catalog**, not upstream engine source code or assets. Original catalog writing: [Blueprint Bin](https://blueprintbin.com/) / [portons/blueprintbin](https://github.com/portons/blueprintbin), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Content license: [pinned license notice](https://github.com/portons/blueprintbin/blob/edd8a6088a08743f4f8d97315dd09dfad9176e0b/CONTENT-LICENSE.md). Repository snapshot at `edd8a6088a08743f4f8d97315dd09dfad9176e0b`.

Changes: consolidated JSON of technique metadata, engineering guide text and evidence, goal and pack metadata, selected source-audit fields. Omitted all images, illustration prompts, upstream source blobs, and unrelated service/agent code. Four goal references have no published technique/guide in this source snapshot; recorded explicitly in `missingGoalReferences`, never invented. Upstream source projects retain their own licenses. Thirty-nine implementations have an unclear upstream license; their architecture descriptions can be studied, but the label is not permission to copy code or assets. No upstream code was copied.

Refreshing is deliberate and offline against a reviewed, clean checkout:

```sh
python3 scripts/import-technique-library.py /path/to/blueprintbin --revision FULL_GIT_COMMIT
```

Review the source license, contents/counts, missing references and diff before accepting a refreshed catalog. Re-run the tests; do not remove attribution. This importer never accesses the network or executes the external catalog software.
