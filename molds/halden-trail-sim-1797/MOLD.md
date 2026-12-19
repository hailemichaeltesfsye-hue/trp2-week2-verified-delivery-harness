# Product Mold: Halden Trail (halden-trail-sim-1797)
- Version: v2
- Virtual Now: 2026-12-14T10:30:00Z

## Original Request
Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same.

## Rules
- **R1** (tomas): Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30 days for unused items.
- **R2** (ivy): Returns between 31 and 60 days of delivery date (or past the holiday window) are eligible for store credit or exchange only.
- **R3** (ivy): Defect replacements within 1 year of delivery date; if replacement unavailable, issue a full refund.
- **R4** (ivy): Final sale items are strictly non-returnable and non-refundable.
- **R5** (tomas): Return shipping label is free if the return is due to a Halden error; otherwise, a $8 label fee is deducted.
- **R6** (tomas): Refund amounts are capped at the total amount paid less any previously refunded amounts.
- **R7** (ivy): Apply a 15% restocking/missing parts deduction if returned items are missing parts.
- **R8** (tomas): Returns on gift orders are eligible for store credit only, issued to the recipient or buyer as specified. Store credit for late returns or general returns gets a 10% bonus on the credit amount, after the label fee.
- **R9** (ivy): Customer ID verification is required for processing returns and exchanges.
- **R10** (tomas): Refunds greater than $150 require manual approval via #refund-approvals (amounts exactly equal to $150 do not).
- **R11** (rosa): Mandatory human escalation triggers: injury/safety reports, legal threats, open payment disputes, or customers with >3 returns in 90 days.
- **R12** (ivy): Kits and bundled items use pro-rata calculations for returns and refunds.

## Defaults (Unanswered Gaps Marked Explicitly)
- **[DEFAULT] timezone_and_date_clock**: Use virtual_now from each delivery/order for all date calculations (day 0 = delivery date). — _Reason_: Required by virtual time contract; never use host wall clock. (Confirm: false)
- **[DEFAULT] unhandled_ticket_routing**: Route unclassified, ambiguous, or error-prone tickets to Rosa Mendes (Head of Customer Operations) for manual triage. — _Reason_: Ensures no customer inquiry is dropped when automation fails or encounters edge cases. (Confirm: true)
- **[DEFAULT] store_credit_expiration**: Store credit issued under R2 or R8 never expires. — _Reason_: Standard consumer-friendly default for outdoor gear retailers unless specified otherwise. (Confirm: true)
- **[DEFAULT] restocking_fee_taxability**: Deduct restocking fees from the refund subtotal before applicable taxes are recalculated. — _Reason_: Standard financial accounting practice for partial returns. (Confirm: true)

## Architectural Decisions
- **logic_vs_llm_boundary**: Keep arithmetic, date windows, thresholds, and idempotency in deterministic code; use model only for unstructured message classification/extraction. — _Reason_: Ensures 100% repeatability on routine rules and predictable low cost per delivery.
- **test_mode_enforcement**: Run all payment and label transactions strictly in test mode as mandated by IT infrastructure settings. — _Reason_: Prevents accidental live charges or label creation during simulation and testing.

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
