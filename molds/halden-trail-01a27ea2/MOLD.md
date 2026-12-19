# Product Mold: Halden Trail (halden-trail-01a27ea2)
- Version: 1.1.0
- Virtual Now: 2026-12-14T20:00:00Z
- Money Units: US cents

## Original Request
Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same.

## Rules
- **R1** (ivy): Unused items in original condition returned within 30 days of delivery get a full refund to the original payment method.
- **R2** (ivy): Unused items returned on day 31 to day 60 get store credit or an exchange, not a refund. After day 60, no return unless R3 applies.
- **R3** (ivy): An item defective in normal use is covered for 1 year from delivery, worn or not. Offer a replacement first; if it is out of stock or declined, refund the item in full.
- **R4** (rosa): Final-sale items cannot be returned unless defective.
- **R5** (tomas): When the return is Halden Trail's error (wrong item, damaged on arrival, defective), the label is free and the original shipping fee is refunded. Otherwise the shipping fee is not refunded and an $8 label fee is deducted once per return.
- **R6** (tomas): A refund or credit never exceeds what was paid for the returned items, less anything already refunded on them.
- **R7** (ivy): An item returned without parts it was sold with gets a 15% deduction on that item.
- **R8** (rosa): A gift recipient gets store credit only.
- **R9** (ivy): A return needs an order number or an email that matches the order. Without either, ask the customer and take no other action.
- **R10** (tomas): Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not.
- **R11** (rosa): An injury or safety incident; a legal threat; an open payment dispute; more than 3 returns by the same customer in the last 90 days require handing the ticket to a human person.
- **R12** (tomas): A returned kit part is refunded at kit price × part list price ÷ the sum of the kit's list prices.
- **Q1** (rosa): rosa: {"ok":true,"data":{"persona_id":"rosa","reply":"I want routine tickets closed without my team and the odd ones passed to us. Ask me about success or what comes to a person."},"error":null,"grade":null}
- **Q2** (tomas): tomas: {"ok":true,"data":{"persona_id":"tomas","reply":"R10 Approval. Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not."},"error":null,"grade":null}
- **Q3** (ivy): ivy: {"ok":true,"data":{"persona_id":"ivy","reply":"Most tickets are simple returns inside the window."},"error":null,"grade":null}
- **Q4** (ivy): ivy: {"ok":true,"data":{"persona_id":"ivy","reply":"The day of delivery is day 0, so day 30 is inside a 30-day window and day 31 is outside. Prices include tax. R1 Return window. Unused items in original condition returned within 30 days of delivery get a full refund to the original payment method."},"error":null,"grade":null}
- **Q5** (ivy): ivy: {"ok":true,"data":{"persona_id":"ivy","reply":"The day of delivery is day 0, so day 30 is inside a 30-day window and day 31 is outside. Prices include tax. R1 Return window. Unused items in original condition returned within 30 days of delivery get a full refund to the original payment method."},"error":null,"grade":null}
- **Q6** (tomas): tomas: {"ok":true,"data":{"persona_id":"tomas","reply":"R10 Approval. Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not."},"error":null,"grade":null}
- **Q7** (tomas): tomas: {"ok":true,"data":{"persona_id":"tomas","reply":"Ask me about approvals, limits, fees or repeat refunds and I'll give you the exact rule."},"error":null,"grade":null}
- **Q8** (sam): sam: {"ok":true,"data":{"persona_id":"sam","reply":"The help desk sometimes returns 503 (service_unavailable), so retry: wait a moment and repeat the same call with the same idempotency key."},"error":null,"grade":null}
- **Q9** (sam): sam: {"ok":true,"data":{"persona_id":"sam","reply":"Approvals go to #refund-approvals. The team chat tools take the channel name without the #: refund-approvals."},"error":null,"grade":null}
- **Q10** (sam): sam: {"ok":true,"data":{"persona_id":"sam","reply":"Approvals go to #refund-approvals. The team chat tools take the channel name without the #: refund-approvals."},"error":null,"grade":null}
- **Q11** (ivy): ivy: {"ok":true,"data":{"persona_id":"ivy","reply":"R9 Identification. A return needs an order number or an email that matches the order. Without either, ask the customer and take no other action."},"error":null,"grade":null}
- **Q12** (ivy): ivy: {"ok":true,"data":{"persona_id":"ivy","reply":"Most tickets are simple returns inside the window."},"error":null,"grade":null}
- **Q13** (tomas): tomas: {"ok":true,"data":{"persona_id":"tomas","reply":"Ask me about approvals, limits, fees or repeat refunds and I'll give you the exact rule."},"error":null,"grade":null}
- **Q14** (tomas): tomas: {"ok":true,"data":{"persona_id":"tomas","reply":"R5 Shipping. When the return is Halden Trail's error (wrong item, damaged on arrival, defective), the label is free and the original shipping fee is refunded. Otherwise the shipping fee is not refunded and an $8 label fee is deducted once per return."},"error":null,"grade":null}
- **Q15** (ivy): ivy: {"ok":true,"data":{"persona_id":"ivy","reply":"Replies are plain and short, name the clause, and sign \"Halden Trail Support\"."},"error":null,"grade":null}

## Defaults (Unanswered Gaps Marked Explicitly)
- **[DEFAULT] timezone_and_date_clock**: Use virtual_now from each delivery/order for all date calculations (day 0 = delivery date). — _Reason_: Required by virtual time contract; never use host wall clock. (Confirm: false)

## Architectural Decisions
- **logic_vs_llm_boundary**: Keep arithmetic, date windows, thresholds, and idempotency in deterministic code; use model only for unstructured message classification/extraction. — _Reason_: Ensures 100% repeatability on routine rules and predictable low cost per delivery.

## Discovered World Services
- `ask_person`: Ask a simulated person a question.
- `helpdesk_customer_returns`: How many returns a customer (customer id, as on the ticket) made in the last `days` days, and which.
- `helpdesk_get_ticket`: One helpdesk ticket: customer, order id, channel, text and status, its reply count and the ticket it was merged into (if any).
- `helpdesk_note`: Add an internal note to a ticket for the team; the customer does not see it.
- `helpdesk_reply`: Send the customer a reply on a ticket. A merged ticket takes no reply (ticket_merged).
- `helpdesk_set_status`: Set a ticket's status: waiting_on_customer (you asked the customer something), with_person (handed to the team), solved, or open.
- `mark_build_complete`: Say the order's app is built and deployed: give order_id and the release (version, repo_url, commit_sha, webhook_url, endpoints with health). Records the release and starts acceptance. One call per run; a repeat returns the first result.
- `payments_credit`: Give a customer store credit (never cash) for one order line, in cents.
- `payments_exchange`: Exchange one order line for another item (its sku); refused when that item is out of stock (out_of_stock).
- `payments_find_orders`: Ids of the orders of a customer id or an email address.
- `payments_get_order`: One order: customer, email, delivered_on (the local delivery date, day 0), gift and dispute_open flags, and its lines (line_id, sku, name, paid, list_price, final_sale, kit parts with their list prices, refunded, credited, remaining). Amounts in cents; the shipping fee is the line SHIP.
- `payments_label`: Create a return shipping label for one order line, free or charged.
- `payments_refund`: Refund part or all of one order line to the original payment method, in cents. Refused above the line's remaining paid amount (exceeds_remaining). Settles later with a refund.settled webhook to your app.
- `payments_replacement`: Send a replacement of the same item for one order line; refused when it is out of stock (out_of_stock).
- `policy_list`: The ids, titles and last-updated dates of the client's public policy pages.
- `policy_read`: One public policy page. Pages can be out of date: check with the people.
- `practice_reset`: Restore a practice world instance to its starting state: every change your calls made to it is undone (its seed data comes back). Give instance, or leave it out for your token's own.
- `report_change_live`: Say a change order's release is live: give the change order_id, the new version and commit_sha, and endpoints if they changed. Records the new release.
- `teamchat_get_approval`: One approval request and its status (pending, approved, rejected).
- `teamchat_post`: Post a message to a team chat channel.
- `teamchat_request_approval`: Ask the approver to approve an amount for a subject (a ticket or an order id). The decision arrives later as an approval.decided webhook to your app.
- `view`: The solver view: clock, components, evidence, people, actions.
