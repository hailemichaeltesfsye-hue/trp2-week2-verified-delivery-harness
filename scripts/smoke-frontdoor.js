import crypto from 'node:crypto';
const BASE_URL = process.env.SMOKE_URL || 'http://localhost:3000/mcp';
const SECRET = process.env.SIMHOURS_REGISTRATION_SECRET || '';
async function callMcp(method, params, id) {
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const t = String(Math.floor(Date.now() / 1000));
    const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
    };
    if (SECRET) {
        const v1 = crypto.createHmac('sha256', SECRET).update(`${t}.${body}`, 'utf8').digest('hex');
        headers['Authorization'] = `Bearer ${SECRET}`;
        headers['X-SimHours-Signature'] = `t=${t},v1=${v1}`;
    }
    const res = await fetch(BASE_URL, { method: 'POST', headers, body });
    const text = await res.text();
    if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${text}`);
    }
    return JSON.parse(text);
}
async function main() {
    console.log('1. Calling tools/list...');
    const list = await callMcp('tools/list', {}, 1);
    console.log('Tools:', list.result.tools.map((t) => t.name));
    console.log('2. Calling describe...');
    const desc = await callMcp('tools/call', { name: 'describe', arguments: {} }, 2);
    console.log('describe:', desc.result.structuredContent);
    console.log('3. Calling submit_order (twice for idempotency)...');
    const orderArgs = {
        order_id: 'ord-smoke-1',
        run_id: 'run-smoke-1',
        kind: 'new_product',
        client_name: 'Halden Trail',
        request_text: 'Handle returns and refunds.',
        world: {
            mcp_url: 'http://localhost:9999/mcp',
            factory_token: 'ftok',
            app_token: 'atok',
            expires_at: '2026-12-20T00:00:00Z',
        },
        virtual_now: '2026-12-14T09:00:00Z',
    };
    const o1 = await callMcp('tools/call', { name: 'submit_order', arguments: orderArgs }, 3);
    const o2 = await callMcp('tools/call', { name: 'submit_order', arguments: orderArgs }, 4);
    console.log('submit_order #1:', o1.result.structuredContent);
    console.log('submit_order #2 (same):', o2.result.structuredContent);
    console.log('4. Calling order_status...');
    const st = await callMcp('tools/call', { name: 'order_status', arguments: { order_id: 'ord-smoke-1' } }, 5);
    console.log('order_status:', st.result.structuredContent);
    console.log('5. Calling deliver (twice for idempotency)...');
    const d1 = await callMcp('tools/call', {
        name: 'deliver',
        arguments: {
            product_id: o1.result.structuredContent.product_id,
            request_id: 'req-smoke-1',
            kind: 'ticket.created',
            virtual_now: '2026-12-14T10:00:00Z',
            payload: { ticket_id: 'T-1' },
        },
    }, 6);
    const d2 = await callMcp('tools/call', {
        name: 'deliver',
        arguments: {
            product_id: o1.result.structuredContent.product_id,
            request_id: 'req-smoke-1',
            kind: 'ticket.created',
            virtual_now: '2026-12-14T10:00:00Z',
            payload: { ticket_id: 'T-1' },
        },
    }, 7);
    console.log('deliver #1:', d1.result.structuredContent);
    console.log('deliver #2 (same):', d2.result.structuredContent);
}
main().catch((err) => {
    console.error(err);
    process.exit(1);
});
