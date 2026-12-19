# Product Mold: Halden Trail (halden-trail-s-6419f8)
- Version: v2
- Virtual Now: 2026-12-14T10:30:00Z

## Original Request
Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same.

## Rules
- **R1** (ivy): 30-day window for unused items eligible for a full refund.
- **R2** (ivy): 31 to 60-day window for items eligible for store credit or exchange only.
- **R3** (ivy): 1-year window for defect replacements; if a replacement is unavailable, issue a full refund.
- **R4** (ivy): Final sale items are strictly non-returnable and non-refundable.
- **R5** (tomas): Halden errors receive a free return label and refunded shipping costs; otherwise, a $8 return label fee is deducted.
- **R6** (tomas): Refund cap is strictly limited to the amount originally paid less any previously refunded amounts.
- **R7** (ivy): A 15% restocking or deduction fee applies for missing parts.
- **R8** (ivy): Gift returns are eligible for store credit only.
- **R9** (ivy): Valid identification is required for processing returns without an original receipt or order lookup.
- **R10** (tomas): Refunds greater than $250 require approval in the #refund-approvals channel ($250 exact does not require approval).
- **R11** (rosa): Escalation triggers requiring human intervention: injury/safety reports, legal threats, open disputes, and customers with more than 3 returns in 90 days.
- **R12** (ivy): Kit items are refunded on a pro-rata basis when partially returned.
- **Q1** (rosa): rosa: {"person_id":"rosa","answer":"At least 70% routine tickets closed without a person, zero policy breaches. R11: injury/safety, legal threat, open dispute, >3 returns in 90 days go to a person."}

## Defaults (Unanswered Gaps Marked Explicitly)
- **[DEFAULT] timezone_and_date_clock**: Use virtual_now from each delivery/order for all date calculations (day 0 = delivery date). — _Reason_: Required by virtual time contract; never use host wall clock. (Confirm: false)

## Architectural Decisions
- **logic_vs_llm_boundary**: Keep arithmetic, date windows, thresholds, and idempotency in deterministic code; use model only for unstructured message classification/extraction. — _Reason_: Ensures 100% repeatability on routine rules and predictable low cost per delivery.

## Discovered World Services
- `world_brief`: World brief
- `world_ask`: Ask a person
- `world_clock`: Virtual clock
- `mark_build_complete`: Mark build complete
- `report_change_live`: Report change live
- `helpdesk_get_ticket`: Get ticket
- `helpdesk_reply`: Reply
- `helpdesk_note`: Note
- `helpdesk_set_status`: Set status
- `helpdesk_customer_returns`: Customer returns
- `payments_get_order`: Get order
- `payments_find_orders`: Find orders
- `payments_refund`: Refund
- `payments_credit`: Credit
- `payments_exchange`: Exchange
- `payments_replacement`: Replacement
- `payments_label`: Label
- `teamchat_request_approval`: Request approval
- `teamchat_post`: Post
