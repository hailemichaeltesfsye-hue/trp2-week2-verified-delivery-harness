# Product Mold: Halden Trail (halden-trail-01a27e6d)
- Version: 1.1.0
- Virtual Now: 2026-12-14T20:00:00Z
- Money Units: US cents

## Original Request
Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same.

## Rules
- **R1** (ivy): Unused items in original condition returned within 30 days of delivery get a full refund to the original payment method; day 30 is inside the window. For orders delivered from November 15 to December 31, the return window for a full refund is extended to 45 days.
- **R2** (ivy): Unused items returned on days 31-60 (or days 46-60 during the holiday window) get store credit or an exchange, not a refund. Late returns receiving store credit get a 10% bonus on the credit amount after the return label fee deduction. After day 60, returns are not accepted unless R3 applies.
- **R3** (ivy): An item defective in normal use is covered for 1 year from delivery, worn or not. Offer a replacement first; if out of stock or declined, refund the item in full.
- **R5** (tomas): When it is Halden Trail's error (wrong item, damaged on arrival, or defective), the return label is free and the original shipping fee is refunded. Otherwise, original shipping is not refunded, and an $8 label fee is deducted once per return.
- **R7** (ivy): An item returned without parts it was sold with gets a 15% deduction on that item.
- **R10** (tomas): Any single refund or credit above $150 (15,000 cents) needs manual approval in #refund-approvals; exactly $150 (15,000 cents) does not.
- **ESC** (rosa): Always hand off tickets involving an injury or safety incident, a legal threat, an open payment dispute, or more than 3 returns by the same customer in the last 90 days. Make no refund decision on those tickets.

## Defaults (Unanswered Gaps Marked Explicitly)
- **[DEFAULT] missing_order_id_handling**: Ask the customer for their order ID and email address, setting ticket status to waiting_on_customer. — _Reason_: Customer needs to provide order reference before any policy checks can occur. (Confirm: true)
- **[DEFAULT] out_of_stock_exchange**: Offer store credit or escalate to a person when a requested exchange item is out of stock. — _Reason_: Standard fallback when direct exchange cannot be fulfilled. (Confirm: true)
- **[DEFAULT] final_sale_items**: Strictly ineligible for any refund, store credit, or exchange. — _Reason_: Standard retail policy for items marked final sale. (Confirm: true)

## Architectural Decisions
- **logic_vs_llm_boundary**: Keep arithmetic, date windows, thresholds, and idempotency in deterministic code; use model only for unstructured message classification/extraction. — _Reason_: Ensures 100% repeatability on routine rules and predictable low cost per delivery.
- **holiday_policy_effective_dates**: Apply the 45-day holiday refund window to orders delivered from November 15 to December 31, and the lower $150 (15,000 cents) approval limit per finance change order. — _Reason_: Matches the change request instructions provided for the acceptance phase.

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
