---
title: "Focus"
description: "How Jonathan Goldfarb decides what to build: saying no to shortcuts, quality gates on every change, and specs reviewed with the people who will live with them."
draft: false
---

Most of what keeps a production system healthy is what you decide not
to build. In my current role I cut third-party integrations that lacked
contractual protections, replaced a debugging datastore nobody could
audit, and kept every change behind lint, type, and security gates,
including the changes coding agents write. Each of those was a no to
something faster.

Each yes gets the same scrutiny. Before a major change, we write the
spec and review it with the business stakeholders who'll live with it.
Product and design leadership later adopted that review.

None of this is specific to one industry. It applies anywhere a wrong
answer costs more than a late one.

If you're weighing what to build and what to skip, I'm glad to
[compare notes]({{< relref "/contact.md" >}}).
