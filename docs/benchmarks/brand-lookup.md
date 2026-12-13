# Whole-word brand lookup

Run `node scripts/bench-brand-lookup.mjs` on Node 26.13.1. For the baseline, copy
the script into a checkout of 04cc8c5 and use the same machine. One warmup batch,
nine timed batches, 9,720 calls per batch. Inputs cover generic meals, canonical
names and paired brands across all 162 entries.

The full scan took 155.4 ms per batch (median). Indexing aliases by first word
took 12.9 ms, 91.7% less time. Each batch returned 9,100 matches. A separate
comparison against the original detector found identical results on 77,356
inputs covering names, aliases, punctuation, substrings and brand pairs.
This measures CPU work in the detector, excluding initialization and network time.
