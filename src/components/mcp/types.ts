import type { ConfigScope, MCPServerConnection } from '../../services/mcp/types.js';

export type ServerInfo = MCPServerConnection;

export type AgentMcpServerInfo = {
  name: string;
  sourceAgents: string[];
  transport: 'stdio' | 'sse' | 'http' | 'ws';
  command?: string;
  url?: string;
  needsAuth: boolean;
  isAuthenticated?: boolean;
};

export type MCPViewState = 'list' | 'detail';
