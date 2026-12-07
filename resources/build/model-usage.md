# What the model work came to

From 8 September to 7 December 2026 I ran 128 Claude Code sessions on this project. Between them they started 766 subagents and took about 102,000 model turns, and the model wrote more than 72 million output tokens.

| | Sessions started | Model turns |
|---|---|---|
| September 2026, from the 8th | 61 | 34,600 |
| October 2026 | 48 | 24,400 |
| November 2026 | 13 | 31,900 |
| December 2026, to the 7th | 8 | 11,100 |

Two of the 130 sessions started ended before the model answered.

## What it covers

The count is every session started in the project's folder in that period. It covers bringing up the boards of the first order, the bench measurements, the second amplifier card, the streamer's firmware, the page at https://quad.gwht.uk and this repository.

It does not cover the design of the first boards, which were ordered on 25 August 2026. I have no session records from before 8 September.

## The models

The main sessions ran on Claude Opus 5.5 (10,900 turns), Claude Fable 5.2 (6,400) and Claude Fable 5.1 (3,200). The agents those sessions started ran on Claude Opus 5.5 (73,300 turns) and Claude Opus 5 (7,400). Fewer than 1 % of the turns ran on any other model.

## What it would cost at list price

At Anthropic's API list prices of 7 December 2026 the tokens come to between $12,100 and $14,400. The range is the two prices for writing to the prompt cache: 1.25 times the input price for a five-minute cache, and twice the input price for a one-hour cache.

That is the list price of the tokens and not what I paid.

## How it was counted

Claude Code keeps a record of each session, with the token usage of every model response. A script read those records, counted each response once by its message and request identifiers, and priced the input, output, cache-write and cache-read tokens of each model from [Anthropic's pricing page](https://platform.claude.com/docs/en/about-claude/pricing).
