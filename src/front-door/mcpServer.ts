import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ConversationTurn } from '../storage/artifacts.js';

export type OrderState =
  | 'queued'
  | 'discovering'
  | 'building'
  | 'testing'
  | 'deploying'
  | 'live'
  | 'failed';

export interface ReleaseRecord {
  product_id: string;
  version: string;
  repo_url: string;
  commit_sha: string;
  image_digest?: string;
  webhook_url?: string;
  endpoints?: Record<string, string>;
  notes?: string;
}

export interface OrderRecord {
  order_id: string;
  run_id: string;
  kind: 'new_product' | 'change';
  product_id: string;
  client_name: string;
  request_text: string;
  world: {
    mcp_url: string;
    factory_token: string;
    app_token: string;
    webhook_secret?: string;
    inbound_url?: string;
    inbound_secret?: string;
    expires_at?: string;
  };
  virtual_now: string;
  model_gateway?: unknown;
  state: OrderState;
  stage: string;
  note: string;
  release?: ReleaseRecord;
  pipeline_issue_id?: string;
  retryable?: boolean;
  completion_retry_count?: number;
  order_retry_count?: number;
  discovery_progress?: { turns: ConversationTurn[]; completedQuestionKeys: string[] };
  accepted_response: {
    accepted: boolean;
    product_id: string;
    message: string;
  };
}

export interface DeliveryResult {
  request_id: string;
  status: 'handled' | 'deferred' | 'rejected';
  served_by_version: string;
  summary: string;
}

export interface HarnessRuntime {
  describe(): Record<string, unknown>;
  submitOrder(input: {
    order_id: string;
    run_id: string;
    kind: 'new_product' | 'change';
    product_id?: string;
    client_name: string;
    request_text: string;
    world: {
      mcp_url: string;
      factory_token: string;
      app_token: string;
      webhook_secret?: string;
      inbound_url?: string;
      inbound_secret?: string;
      expires_at?: string;
    };
    virtual_now: string;
    model_gateway?: unknown;
  }): Promise<{ accepted: boolean; product_id: string; message: string }>;
  getOrderStatus(order_id: string): {
    state: OrderState;
    stage: string;
    note: string;
    release?: string;
  };
  deliver(input: {
    product_id: string;
    request_id: string;
    kind: string;
    virtual_now: string;
    payload: unknown;
  }): Promise<DeliveryResult>;
}

function toolJson(data: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
    structuredContent: data,
  };
}

export function createFactoryMcpServer(runtime: HarnessRuntime): McpServer {
  const server = new McpServer({
    name: 'copperline-verified-delivery-harness',
    version: '0.2.0',
  });

  server.registerTool(
    'describe',
    {
      description: 'Describe the harness capabilities, harnesses, and models (Factory contract v1).',
      inputSchema: z.object({}),
    },
    async () => {
      return toolJson(runtime.describe());
    }
  );

  server.registerTool(
    'submit_order',
    {
      description: 'Submit a new_product or change order to build and deploy.',
      inputSchema: z.object({
        order_id: z.string(),
        run_id: z.string(),
        kind: z.enum(['new_product', 'change']),
        product_id: z.string().optional(),
        client_name: z.string(),
        request_text: z.string(),
        world: z
          .object({
            mcp_url: z.string(),
            factory_token: z.string(),
            app_token: z.string(),
            webhook_secret: z.string().optional(),
            inbound_url: z.string().optional(),
            inbound_secret: z.string().optional(),
            expires_at: z.string().optional(),
          })
          .passthrough(),
        virtual_now: z.string(),
        model_gateway: z.any().optional(),
      }),
    },
    async (input) => {
      const result = await runtime.submitOrder(input);
      return toolJson(result);
    }
  );

  server.registerTool(
    'order_status',
    {
      description: 'Check current build/deployment status of an order.',
      inputSchema: z.object({
        order_id: z.string(),
      }),
    },
    async ({ order_id }) => {
      const status = runtime.getOrderStatus(order_id);
      return toolJson(status);
    }
  );

  server.registerTool(
    'deliver',
    {
      description: 'Deliver a live request or event to the deployed product.',
      inputSchema: z.object({
        product_id: z.string(),
        request_id: z.string(),
        kind: z.string(),
        virtual_now: z.string(),
        payload: z.any(),
      }),
    },
    async (input) => {
      const result = await runtime.deliver(input);
      const bounded: DeliveryResult = {
        ...result,
        summary: String(result.summary || '').slice(0, 2000),
      };
      return toolJson(bounded as unknown as Record<string, unknown>);
    }
  );

  return server;
}
