// Error workflow: n8n calls this with details of any failed execution of a workflow
// whose settings point here. Shape: { execution: { id, url, error, lastNodeExecuted }, workflow: { id, name } }
const e = $input.first().json;
const exec = e.execution ?? {};
const err = exec.error ?? {};

return [{
  json: {
    run_id: String(exec.id ?? 'unknown'),
    workflow: e.workflow?.name ?? 'unknown',
    status: 'failed',
    failed_node: exec.lastNodeExecuted ?? null,
    error_message: String(err.message ?? 'Unknown error').slice(0, 1000),
    execution_url: exec.url ?? null,
    slackText:
      ':rotating_light: *' + (e.workflow?.name ?? 'Workflow') + '* failed at *' +
      (exec.lastNodeExecuted ?? '?') + '*\n> ' + String(err.message ?? 'Unknown error').slice(0, 300) +
      (exec.url ? '\n<' + exec.url + '|Open execution>' : ''),
  },
}];
