# Product Mold: Halden Trail (halden-trail-s-1a05f4)
- Version: 1.1.0
- Virtual Now: 2026-12-14T10:30:00Z
- Money Units: whole currency units

## Original Request
Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same.

## Rules
- **R1** (ivy): Refund for unused items within 30 days (except holiday window).
- **R2** (ivy): Store credit or exchange for returns between 31-60 days (except holiday window).
- **R3** (ivy): Defect replacement within 1 year, then refund if replacement not possible.
- **R4** (ivy): Final sale items are not eligible for return or refund.
- **R5** (tomas): If Halden error, provide free return label and refund shipping; otherwise, charge $8 label fee.
- **R6** (tomas): Refunds capped at amount paid less any previous refunds.
- **R7** (ivy): If parts are missing, deduct 15% from refund.
- **R8** (ivy): Gift returns receive store credit only.
- **R9** (ivy): ID required for all returns.
- **R10** (change_order): Refunds over $150 require approval in #refund-approvals channel; $150 or less does not.
- **R11** (rosa): Escalate to human if injury/safety, legal threat, open dispute, or more than 3 returns in 90 days.
- **R12** (ivy): Kit returns are refunded pro-rata.
- **R1a** (change_order): Refund for unused items within 45 days if delivered between November 15 and December 31 (inclusive).
- **R2a** (change_order): Store credit or exchange for returns between 46-60 days if delivered between November 15 and December 31 (inclusive).
- **R2b** (change_order): Store credit for late returns (after refund window) gets a 10% bonus on the credit amount after label fee deduction.

## Defaults (Unanswered Gaps Marked Explicitly)
- **[DEFAULT] money_in_cents**: false — _Reason_: No explicit cents vs whole-unit indicator in schemas or discovery Q&A; defaulted to false (verify per tool response fields). (Confirm: true)
- **[DEFAULT] refund_window_inclusive**: inclusive (>=) — _Reason_: No explicit answer on strict vs inclusive; defaulting to inclusive for customer fairness. (Confirm: true)
- **[DEFAULT] timezone**: virtual_now (unspecified offset) — _Reason_: Only 'virtual_now' mentioned, no explicit timezone or cutoff time provided. (Confirm: true)
- **[DEFAULT] partial_refunds_allowed**: true — _Reason_: Kit pro-rata and missing parts deduction imply partial refunds are allowed, but not explicitly stated for all cases. (Confirm: true)
- **[DEFAULT] item_count_handling**: not specified — _Reason_: No explicit answer on how item_count is handled in partial refunds. (Confirm: true)
- **[DEFAULT] duplicate_ticket_merge_scope**: not specified — _Reason_: No explicit answer on merge scope (order, week, box). (Confirm: true)
- **[DEFAULT] gift_card_refund_policy**: not specified — _Reason_: No explicit answer on refund window or policy for gift cards. (Confirm: true)
- **[DEFAULT] VIP_or_office_account_rules**: not specified — _Reason_: No explicit rules for VIP or office accounts. (Confirm: true)
- **[DEFAULT] evidence_requirements**: not specified — _Reason_: No explicit evidence requirements for safety, allergen, privacy, or office returns. (Confirm: true)
- **[DEFAULT] currency_conversion_rules**: not specified — _Reason_: No explicit rules for currency conversion or multi-currency handling. (Confirm: true)
- **[DEFAULT] discount_and_gift_card_refund_handling**: not specified — _Reason_: No explicit answer on how discounts or gift cards are factored into refund calculations. (Confirm: true)
- **[DEFAULT] required_tool_schema_fields**: not specified — _Reason_: No explicit schema or required fields provided for return/refund tools. (Confirm: true)
- **[DEFAULT] idempotency_key_format**: not specified — _Reason_: Idempotency keys required, but no format specified. (Confirm: true)
- **[DEFAULT] transient_error_retry_policy**: retry on 503, approval.decided can arrive twice — _Reason_: Helpdesk may return 503, retry required; approval.decided may be duplicated. (Confirm: true)
- **[DEFAULT] reply_formatting**: Sign as 'Halden Trail Support' — _Reason_: Support replies must be signed as 'Halden Trail Support'; no other formatting rules specified. (Confirm: true)
- **[DEFAULT] store_credit_bonus_rounding**: not specified — _Reason_: No explicit answer on rounding or truncation for 10% bonus calculation. (Confirm: true)
- **[DEFAULT] store_credit_bonus_applicability**: late returns only — _Reason_: Change order specifies 10% bonus for late returns (after refund window), not all store credits. (Confirm: true)
- **[DEFAULT] label_fee_variability**: fixed $8 unless Halden error — _Reason_: Explicitly stated as $8 unless Halden error; no mention of variability. (Confirm: true)

## Architectural Decisions
- **money_in_cents**: false — _Reason_: No explicit statement in any answer or schema that amounts are in cents/minor units. All references are in whole dollars.
- **approval limits**: Refunds over $250 require approval in #refund-approvals; $250 or less does not. — _Reason_: Explicitly stated by finance lead.
- **human escalation**: Escalate injury/safety, legal threat, open dispute, or >3 returns in 90 days to a person. — _Reason_: Explicitly stated by head of customer operations.
- **test mode and error handling**: Test mode only; idempotency keys required on every money call; retry on 503; approval.decided can arrive twice. — _Reason_: Explicitly stated by IT lead.
- **refund and return windows**: 30 days for unused refund, 31-60 days for store credit/exchange, 1 year for defect replacement. — _Reason_: Explicitly stated by support team lead.
- **final sale**: Final sale items are not eligible for return or refund. — _Reason_: Explicitly stated by support team lead.
- **money_units**: money_in_cents=false — _Reason_: No tool schema or discovery Q&A explicitly states that amounts are in cents or minor units. All schemas use 'amount' as a number, and all references are in whole dollars (e.g., $8 label fee, $150 approval limit).
- **holiday refund window**: Orders delivered between November 15 and December 31 (inclusive) get 45 days for full refund; otherwise, 30 days. — _Reason_: Change order explicitly states the holiday window and refund period.
- **holiday store credit window**: Orders delivered between November 15 and December 31 (inclusive) get store credit/exchange for returns between 46-60 days. — _Reason_: Change order extends the store credit window for holiday deliveries.
- **store credit bonus**: Late returns (after refund window) get a 10% bonus on store credit after label fee deduction. — _Reason_: Change order explicitly states bonus applies to late returns after label fee.
- **refund approval limit**: Refunds over $150 require approval in #refund-approvals; $150 or less does not. — _Reason_: Change order lowers the approval threshold from $250 to $150.
- **partial refunds**: Allowed (implied by kit pro-rata and missing parts deduction). — _Reason_: Existing rules for pro-rata and deductions imply partial refunds are supported.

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
