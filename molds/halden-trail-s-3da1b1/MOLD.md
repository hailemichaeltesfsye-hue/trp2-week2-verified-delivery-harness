# Product Mold: Halden Trail (halden-trail-s-3da1b1)
- Version: 1.1.0
- Virtual Now: 2026-12-14T10:30:00Z
- Money Units: USD

## Original Request
Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same.

## Rules
- **R1** (ivy): Orders delivered within 30 days are eligible for an unused refund.
- **R2** (ivy): Orders delivered between 31 and 60 days are eligible for store credit or exchange.
- **R3** (ivy): Defective items have a 1-year window for replacement, followed by a refund if replacement is unavailable.
- **R4** (ivy): Final sale items are non-returnable.
- **R5** (tomas): Halden errors result in a free return label and refunded shipping; otherwise, an $8 label fee applies.
- **R6** (tomas): Refunds and credits are capped at the amount paid less any previously refunded amounts.
- **R7** (ivy): A 15% deduction applies for missing parts on returned items.
- **R8** (ivy): Gifts are eligible for store credit only.
- **R9** (ivy): Identification is required for processing returns.
- **R10** (tomas): Refunds exceeding $150 require approval in the #refund-approvals channel.
- **R11** (rosa): Tickets involving injury/safety, legal threats, open disputes, or >3 returns in 90 days must be routed to a person.
- **R12** (ivy): Kit items are refunded on a pro-rata basis.
- **R13** (rosa): Holiday return policy: Orders delivered from November 15 to December 31 get 45 days for a full refund.
- **R14** (tomas): Late returns for store credit receive a 10% bonus on the credit amount, applied after the label fee.
- **R15** (rosa): At least 70% of routine tickets must be closed without human intervention, with zero policy breaches.

## Defaults (Unanswered Gaps Marked Explicitly)
- **[DEFAULT] timezone_and_date_clock**: Use virtual_now from each delivery/order for all date calculations (day 0 = delivery date). — _Reason_: Required by virtual time contract; never use host wall clock. (Confirm: false)
- **[DEFAULT] holiday_return_window_eligibility**: Holiday return window of 45 days applies strictly to orders delivered between November 15 and December 31 inclusive. — _Reason_: Ensures exact deterministic evaluation of holiday orders. (Confirm: true)
- **[DEFAULT] approval_channel**: #refund-approvals — _Reason_: Specified in Tomas's rule R10. (Confirm: false)
- **[DEFAULT] currency_unit**: Standard currency units (dollars, floating point numbers in payments API). — _Reason_: Consistent with previous deployment settings and API schemas. (Confirm: false)

## Architectural Decisions
- **logic_vs_llm_boundary**: Keep arithmetic, date windows, thresholds, and idempotency in deterministic code; use model only for unstructured message classification/extraction. — _Reason_: Ensures 100% repeatability on routine rules and predictable low cost per delivery.
- **holiday_policy_effective_scope**: Apply the holiday return window (45 days) to any order delivered between November 15 and December 31, regardless of when the ticket was created, provided it is within the return window. — _Reason_: Standard retail holiday policy interpretation.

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
