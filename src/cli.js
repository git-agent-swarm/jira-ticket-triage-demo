import fs from "node:fs";
import path from "node:path";
import { buildJiraIssuePayload, triageTicket } from "./jiraTicketTriage.js";

const inputPath = process.argv[2] || "sample-tickets.json";
const projectKey = process.env.JIRA_PROJECT_KEY || "OPS";
const tickets = JSON.parse(fs.readFileSync(path.resolve(inputPath), "utf8"));

const output = tickets.map((ticket) => ({
  triage: triageTicket(ticket),
  jiraPayload: buildJiraIssuePayload(ticket, { projectKey })
}));

console.log(JSON.stringify(output, null, 2));
