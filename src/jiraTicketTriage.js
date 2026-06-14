const DEFAULT_API_VERSION = "3";
const MAX_SUMMARY_LENGTH = 255;

const PRIORITY_SCORES = [
  { name: "Highest", threshold: 9 },
  { name: "High", threshold: 6 },
  { name: "Medium", threshold: 3 },
  { name: "Low", threshold: 0 }
];

const URGENT_TERMS = [
  "blocked",
  "broken",
  "cannot",
  "crash",
  "down",
  "error",
  "fail",
  "lost revenue",
  "losing",
  "outage",
  "urgent"
];

class JiraTriageError extends Error {
  constructor(message, meta = {}) {
    super(message);
    this.name = "JiraTriageError";
    this.meta = meta;
  }
}

function requireString(value, name) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new JiraTriageError(`Missing required Jira triage field: ${name}`, {
      field: name
    });
  }

  return value.trim();
}

function truncateSummary(value) {
  const summary = requireString(value, "title").replace(/\s+/g, " ");
  return summary.length > MAX_SUMMARY_LENGTH
    ? `${summary.slice(0, MAX_SUMMARY_LENGTH - 1)}...`.slice(0, MAX_SUMMARY_LENGTH)
    : summary;
}

function slugLabel(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function uniqueLabels(labels) {
  return [...new Set(labels.map(slugLabel).filter(Boolean))];
}

function scoreTicket(ticket) {
  const severity = String(ticket.severity || "medium").toLowerCase();
  let score = { critical: 8, high: 6, medium: 3, low: 1 }[severity] ?? 3;
  const combined = `${ticket.title || ""} ${ticket.description || ""}`.toLowerCase();

  if (URGENT_TERMS.some((term) => combined.includes(term))) score += 2;
  if (Number(ticket.blockedUsers || 0) >= 3) score += 2;
  if (Number(ticket.revenueImpact || 0) >= 1000) score += 2;
  if (ticket.dueDate && Number.isFinite(Date.parse(ticket.dueDate))) {
    const dueInDays = (Date.parse(ticket.dueDate) - Date.now()) / 86_400_000;
    if (dueInDays <= 2) score += 1;
  }

  return score;
}

function priorityForScore(score) {
  return PRIORITY_SCORES.find((priority) => score >= priority.threshold).name;
}

function inferIssueType(ticket) {
  const text = `${ticket.title || ""} ${ticket.description || ""}`.toLowerCase();

  if (/(bug|broken|crash|error|fail|outage|cannot)/.test(text)) {
    return "Bug";
  }

  if (/(want|need|feature|add|build|request|summary|dashboard|report)/.test(text)) {
    return "Story";
  }

  return "Task";
}

function buildLabels(ticket, triage) {
  return uniqueLabels([
    ticket.source,
    ticket.customer,
    triage.issueType,
    triage.priority,
    ...(Array.isArray(ticket.tags) ? ticket.tags : [])
  ]);
}

function adfParagraph(text) {
  return {
    type: "paragraph",
    content: [{ type: "text", text }]
  };
}

function buildAdfDescription(ticket, triage) {
  const lines = [
    `Customer: ${ticket.customer || "Unknown"}`,
    `Source: ${ticket.source || "unknown"}`,
    `Priority: ${triage.priority}`,
    `Issue type: ${triage.issueType}`,
    `Blocked users: ${Number(ticket.blockedUsers || 0)}`,
    `Revenue impact: $${Number(ticket.revenueImpact || 0).toFixed(2)}`,
    "",
    ticket.description || "No description provided."
  ];

  if (ticket.email) {
    lines.splice(1, 0, `Contact: ${ticket.email}`);
  }

  return {
    type: "doc",
    version: 1,
    content: lines.map(adfParagraph)
  };
}

function triageTicket(ticket) {
  const title = truncateSummary(ticket.title);
  const score = scoreTicket(ticket);
  const issueType = inferIssueType(ticket);
  const priority = priorityForScore(score);
  const triage = { title, score, issueType, priority };

  return {
    ...triage,
    labels: buildLabels(ticket, triage)
  };
}

function buildJiraIssuePayload(ticket, options = {}) {
  const projectKey = requireString(options.projectKey, "projectKey");
  const triage = triageTicket(ticket);
  const fields = {
    project: { key: projectKey },
    summary: triage.title,
    description: buildAdfDescription(ticket, triage),
    issuetype: { name: options.issueType || triage.issueType },
    priority: { name: options.priority || triage.priority },
    labels: triage.labels
  };

  if (options.componentName) {
    fields.components = [{ name: options.componentName }];
  }

  return { fields };
}

function cleanSiteUrl(siteUrl) {
  return requireString(siteUrl, "siteUrl").replace(/\/+$/, "");
}

function issueEndpoint(config) {
  if (config.cloudId && config.oauthAccessToken) {
    return `https://api.atlassian.com/ex/jira/${encodeURIComponent(config.cloudId)}/rest/api/${DEFAULT_API_VERSION}/issue`;
  }

  return `${cleanSiteUrl(config.siteUrl)}/rest/api/${DEFAULT_API_VERSION}/issue`;
}

function authHeader(config) {
  if (config.oauthAccessToken) {
    return `Bearer ${requireString(config.oauthAccessToken, "oauthAccessToken")}`;
  }

  const email = requireString(config.email, "email");
  const apiToken = requireString(config.apiToken, "apiToken");
  return `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}`;
}

function redactMeta(value) {
  if (value == null) return value;
  if (Array.isArray(value)) return value.map(redactMeta);
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        /authorization|token|password|secret/i.test(key) ? "[redacted]" : redactMeta(entry)
      ])
    );
  }
  if (typeof value === "string") {
    return value
      .replace(/Basic\s+[A-Za-z0-9+/=]+/g, "Basic [redacted]")
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer [redacted]");
  }
  return value;
}

async function createJiraIssue(ticket, config = {}) {
  const fetchImpl = config.fetch || globalThis.fetch;

  if (typeof fetchImpl !== "function") {
    throw new JiraTriageError("A fetch implementation is required", {
      field: "fetch"
    });
  }

  const payload = buildJiraIssuePayload(ticket, {
    projectKey: config.projectKey,
    componentName: config.componentName,
    issueType: config.issueType,
    priority: config.priority
  });
  const endpoint = issueEndpoint(config);
  const headers = {
    accept: "application/json",
    authorization: authHeader(config),
    "content-type": "application/json"
  };

  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(payload)
  });
  const text = await response.text();
  let body;

  try {
    body = text ? JSON.parse(text) : {};
  } catch (error) {
    throw new JiraTriageError("Jira response was not valid JSON", {
      status: response.status,
      responseText: redactMeta(text),
      cause: error.message
    });
  }

  if (!response.ok) {
    throw new JiraTriageError(`Jira issue create failed with HTTP ${response.status}`, {
      status: response.status,
      body: redactMeta(body),
      request: redactMeta({ endpoint, headers })
    });
  }

  return {
    key: body.key,
    id: body.id,
    self: body.self,
    triage: triageTicket(ticket)
  };
}

function loadConfigFromEnv(env = process.env) {
  return {
    siteUrl: env.JIRA_SITE_URL,
    projectKey: env.JIRA_PROJECT_KEY,
    email: env.JIRA_EMAIL,
    apiToken: env.JIRA_API_TOKEN,
    cloudId: env.JIRA_CLOUD_ID,
    oauthAccessToken: env.JIRA_OAUTH_ACCESS_TOKEN
  };
}

export {
  JiraTriageError,
  buildJiraIssuePayload,
  createJiraIssue,
  inferIssueType,
  issueEndpoint,
  loadConfigFromEnv,
  redactMeta,
  slugLabel,
  triageTicket
};
