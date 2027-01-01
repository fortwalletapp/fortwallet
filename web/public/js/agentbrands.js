'use strict';
// The agents that people already use, and how each one is connected to a pocket of Fort Wallet: the same address for all of them (MCP, the common language of agents), typed in another menu each time.
// The steps were read in the help pages of each of them on 1 January 2027. None of them is a partner of Fort Wallet: their names and their
// marks (img/ai, as their makers publish them) say which one a person connects, and nothing else.
(function (root, make) {
  const m = make();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.FWBrands = m;
})(typeof self !== 'undefined' ? self : this, () => {
  const NETS = [4663, 8453, 42161, 10, 137, 56, 1, 31337]; // the networks with the lowest fees first
  const LOOKS = 8; // the colours of an island
  const JSON_ = '{ "mcpServers": { "fortwallet": { "url": "{url}" } } }';
  // key (and its mark: img/ai/key.svg), name, its colour on our pages, for whom it is open (plan), the steps, a command to copy, the addresses where it receives its answer
  const LIST = [
    {
      key: 'claude',
      name: 'Claude',
      by: 'Anthropic',
      tint: '#D97757',
      steps: [
        'Open Settings, then Connectors.',
        'Press "Add custom connector", paste the address, then "Continue".',
        'Press "Connect", and choose this agent on the page of Fort Wallet.',
      ],
      plan: 'Every plan. One connector of this kind on the free plan.',
      hosts: ['claude.ai', 'claude.com', 'anthropic.com'],
    },
    {
      key: 'chatgpt',
      name: 'ChatGPT',
      by: 'OpenAI',
      tint: '#10A37F',
      steps: [
        'On the web, open Settings, then "Security and login", and turn on "Developer mode".',
        'Open "Plugins", press the plus button, and create an app with this address. Authentication: OAuth.',
        'Press "Connect", and choose this agent on the page of Fort Wallet.',
      ],
      plan: 'Plus, Pro, Business, Enterprise and Edu, on the web. On some plans ChatGPT can only read: it sees the pocket, and cannot pay.',
      hosts: ['chatgpt.com', 'openai.com'],
    },
    {
      key: 'grok',
      name: 'Grok',
      by: 'xAI',
      tint: '#8E9AAF',
      steps: [
        'Open grok.com/connectors.',
        'Press "New Connector", choose "Custom", give a name and paste the address.',
        'Press "Connect" and let the window of Fort Wallet open.',
      ],
      plan: '',
      hosts: ['grok.com', 'x.ai'],
      link: 'https://grok.com/connectors',
    },
    {
      key: 'gemini',
      name: 'Gemini',
      by: 'Google',
      tint: '#7A8CF0',
      steps: [
        'On gemini.google.com, open Settings, then "Connected Apps".',
        'Under "Custom apps", press "Add a custom app" and paste the address.',
        'Choose this agent on the page of Fort Wallet. Afterwards it also works in the mobile app.',
      ],
      plan: 'In the United States only for now, from 18 years old.',
      hosts: ['google.com', 'googleusercontent.com'],
    },
    {
      key: 'perplexity',
      name: 'Perplexity',
      by: 'Perplexity',
      tint: '#20B8CD',
      steps: [
        'Open "Plugins" in the sidebar.',
        'Press "Add custom", then "Add MCP connector", give a name and paste the address.',
        'Choose this agent on the page of Fort Wallet.',
      ],
      plan: 'Pro, Max and Enterprise.',
      hosts: ['perplexity.ai'],
    },
    {
      key: 'mistral',
      name: 'Le Chat',
      by: 'Mistral',
      tint: '#FA520F',
      steps: [
        'Open "Connectors", then press "Add Connector".',
        'Open the tab "Custom MCP Connector", give a name without spaces and paste the address.',
        'Press "Connect", and choose this agent on the page of Fort Wallet.',
      ],
      plan: 'Every plan. In a team, its administrator does it.',
      hosts: ['mistral.ai'],
    },
    {
      key: 'copilot',
      name: 'Copilot Studio',
      by: 'Microsoft',
      tint: '#4B9FE1',
      steps: [
        'Open your agent, then "Tools", "Add a tool", "New tool", "Model Context Protocol".',
        'Paste the address. Authentication: OAuth 2.0, type "Dynamic discovery".',
        'Create the connection, and choose this agent on the page of Fort Wallet.',
      ],
      plan: '',
      hosts: ['microsoft.com', 'azure-apim.net', 'powerplatform.com', 'powerapps.com'],
    },
    {
      key: 'manus',
      name: 'Manus',
      by: 'Manus',
      tint: '#B8B0A2',
      steps: [
        'Open "Connectors", then "Create".',
        'Choose "Add MCP by URL", give a name and paste the address.',
        'Choose this agent on the page of Fort Wallet.',
      ],
      plan: '',
      hosts: ['manus.im'],
    },
    {
      key: 'cursor',
      name: 'Cursor',
      by: 'Anysphere',
      tint: '#C9CED6',
      steps: [
        'Open Settings, then "MCP", then "Add new MCP server".',
        'Paste these lines, and save.',
        'Press "Connect", and choose this agent on the page of Fort Wallet.',
      ],
      copy: [JSON_],
      plan: '',
      hosts: ['cursor.com', 'cursor:'],
    },
    {
      key: 'vscode',
      name: 'VS Code',
      by: 'GitHub Copilot',
      tint: '#3BA3F2',
      steps: [
        'Open the command palette, and choose "MCP: Add Server".',
        'Choose "HTTP", paste the address, and name it fortwallet.',
        'Accept the sign-in, and choose this agent on the page of Fort Wallet.',
      ],
      plan: '',
      hosts: ['vscode.dev', 'vscode:', 'vscode-insiders:'],
    },
    {
      key: 'claudecode',
      name: 'Claude Code',
      by: 'Anthropic',
      tint: '#D97757',
      steps: ['Type this line in your terminal.', 'In Claude Code, type /mcp, choose fortwallet, then "Authenticate".'],
      copy: ['claude mcp add --transport http fortwallet {url}'],
      plan: '',
      hosts: [],
      says: /claude code/i,
    },
    {
      key: 'codex',
      name: 'Codex',
      by: 'OpenAI',
      tint: '#10A37F',
      steps: ['Type these two lines in your terminal.', 'Choose this agent on the page of Fort Wallet that opens.'],
      copy: ['codex mcp add fortwallet --url {url}', 'codex mcp login fortwallet'],
      plan: '',
      hosts: [],
      says: /codex/i,
    },
    {
      key: 'geminicli',
      name: 'Gemini CLI',
      by: 'Google',
      tint: '#7A8CF0',
      steps: [
        'Type this line in your terminal.',
        'In Gemini CLI, type /mcp auth fortwallet, and choose this agent on the page of Fort Wallet.',
      ],
      copy: ['gemini mcp add --transport http fortwallet {url}'],
      plan: '',
      hosts: [],
      says: /gemini cli/i,
    },
    {
      key: 'grokbuild',
      name: 'Grok Build',
      by: 'xAI',
      tint: '#8E9AAF',
      steps: ['Type this line in your terminal.', 'In Grok, type /mcps, choose fortwallet, and sign in.'],
      copy: ['grok mcp add --transport http fortwallet {url}'],
      plan: '',
      hosts: [],
      says: /^grok/i,
    },
    {
      key: 'n8n',
      name: 'n8n',
      by: 'n8n',
      tint: '#EA4B71',
      steps: [
        'Add the node "MCP Client Tool" to your agent.',
        'Transport: HTTP Streamable. Endpoint: this address. Authentication: MCP OAuth2.',
        'Create the credential, and choose this agent on the page of Fort Wallet.',
      ],
      plan: '',
      hosts: ['n8n.cloud', 'n8n.io'],
      path: '/rest/oauth2-credential/callback',
    },
    {
      key: 'other',
      name: 'Another agent',
      by: '',
      tint: '#86A6E6',
      steps: [
        'Give it this address, if it speaks MCP: it opens the page of Fort Wallet by itself.',
        'A program of yours can send a key instead, in the header "Authorization: Bearer". Make one below.',
      ],
      plan: '',
      hosts: [],
      other: true,
    },
  ];
  /** our own: it talks to nobody, and executes the orders that its owner wrote */ const HOUSE = {
    key: 'fort',
    name: 'Fort Agent',
    by: 'Fort Wallet',
    tint: '#E3B04B',
    house: true,
    steps: [],
    plan: '',
    hosts: [],
  };
  const byKey = (k) => (k === HOUSE.key ? HOUSE : LIST.find((b) => b.key === k) || null);
  /** which one is asking? Read from the address where it receives its answer, which it cannot choose freely, before the name that it gives itself. null: we do not know it */
  function of(redirect, name) {
    let u;
    try {
      u = new URL(redirect);
    } catch {
      return null;
    }
    const local = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname);
    if (u.protocol === 'https:')
      return (
        LIST.find((b) => b.hosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) ||
        LIST.find((b) => b.path && u.pathname.endsWith(b.path)) ||
        null
      );
    if (local)
      return (
        LIST.find((b) => b.says && b.says.test(String(name || ''))) ||
        LIST.find(
          (b) =>
            !b.other &&
            String(name || '')
              .toLowerCase()
              .includes(b.name.toLowerCase())
        ) ||
        null
      );
    return LIST.find((b) => b.hosts.includes(u.protocol)) || null;
  }
  return { LIST, HOUSE, NETS, LOOKS, byKey, of, ask: 'mcp' };
});
