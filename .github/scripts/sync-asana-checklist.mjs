#!/usr/bin/env node

const API_BASE = 'https://app.asana.com/api/1.0';
const PROJECT_GID = '1221799807114732';
const BUILD_STATUS_FIELD_GID = '1221799944428291';
const STATUS_OPTIONS = {
  in_progress: '1221799944428293',
  in_review: '1221799944428294',
  done: '1221799473757190',
};
const COMPLETED_SECTION_GID = '1221799944427906';
const LOG = '[royal-lab-asana-sync]';

const TAGS = [
  { key: 'step15', label: 'Step 15', prefix: /^\s*step\s*15\s*:/i },
  { key: 'step19', label: 'Step 19', prefix: /^\s*step\s*19\s*:/i },
  { key: 'step20', label: 'Step 20', prefix: /^\s*step\s*20\s*:/i },
  { key: 'step21', label: 'Step 21', prefix: /^\s*step\s*21\s*:/i },
  { key: 'step22', label: 'Step 22', prefix: /^\s*step\s*22\s*:/i },
  { key: 'step23', label: 'Step 23', prefix: /^\s*step\s*23\s*:/i },
  { key: 'step24', label: 'Step 24', prefix: /^\s*step\s*24\s*:/i },
  { key: 'step25', label: 'Step 25', prefix: /^\s*step\s*25\s*:/i },
  { key: 'step41', label: 'Step 4.1', prefix: /^\s*step\s*4\.1\s*:/i },
  { key: 'step42', label: 'Step 4.2', prefix: /^\s*step\s*4\.2\s*:/i },
  { key: 'm1', label: 'M1', prefix: /^\s*m\s*1\s*:/i },
  { key: 'm2', label: 'M2', prefix: /^\s*m\s*2\s*:/i },
];
const TAG_BY_KEY = new Map(TAGS.map((tag) => [tag.key, tag]));

function log(message) {
  console.log(LOG + ' ' + message);
}

function envBool(name) {
  return String(process.env[name] || '').trim().toLowerCase() === 'true';
}

function parseJsonArray(value, label) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch (error) {
    log('Could not parse ' + label + ' as JSON; ignoring it. ' + error.message);
    return [];
  }
}

function extractReferences(texts) {
  const taskGids = new Set();
  const tags = new Set();
  const oneUrl = /https:\/\/app\.asana\.com\/1\/\d+\/(?:(?:project\/(\d+)\/)?task\/(\d+))/gi;
  const oldUrl = /https:\/\/app\.asana\.com\/0\/(\d+)\/(\d+)/gi;
  const tagPattern = /\b(step\s*(?:4\.1|4\.2|15|19|20|21|22|23|24|25)|m\s*[12])\b/gi;

  for (const text of texts) {
    if (!text) continue;
    let match;
    while ((match = oneUrl.exec(text)) !== null) {
      const projectGid = match[1] || null;
      const taskGid = match[2];
      if (projectGid && projectGid !== PROJECT_GID) {
        log('Ignoring Asana URL for a different project (' + projectGid + ').');
      } else {
        taskGids.add(taskGid);
      }
    }
    while ((match = oldUrl.exec(text)) !== null) {
      const projectGid = match[1];
      const taskGid = match[2];
      if (projectGid !== PROJECT_GID) {
        log('Ignoring legacy Asana URL for a different project (' + projectGid + ').');
      } else {
        taskGids.add(taskGid);
      }
    }
    while ((match = tagPattern.exec(text)) !== null) {
      const key = match[1].toLowerCase().replace(/[.\s]/g, '');
      if (TAG_BY_KEY.has(key)) tags.add(key);
    }
  }
  return { taskGids, tags };
}

async function githubPullRequestCommitMessages() {
  const number = String(process.env.PR_NUMBER || '').trim();
  const repo = String(process.env.GITHUB_REPOSITORY || '').trim();
  const token = String(process.env.GITHUB_TOKEN || '').trim();
  if (!number || !repo || !token) return [];

  const messages = [];
  for (let page = 1; page <= 10; page += 1) {
    const url = 'https://api.github.com/repos/' + repo +
      '/pulls/' + number + '/commits?per_page=100&page=' + page;
    const response = await fetch(url, {
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500);
      log('Warning: could not read PR commit messages (' + response.status + '): ' + detail);
      break;
    }
    const commits = await response.json();
    if (!Array.isArray(commits)) break;
    messages.push(...commits.map((item) => item && item.commit && item.commit.message).filter(Boolean));
    if (commits.length < 100) break;
  }
  return messages;
}

async function asanaRequest(path, options = {}) {
  const token = String(process.env.ASANA_PAT || '').trim();
  const response = await fetch(API_BASE + path, {
    method: options.method || 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: options.data ? JSON.stringify({ data: options.data }) : undefined,
  });
  const raw = await response.text();
  let payload = {};
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = { raw };
    }
  }
  if (!response.ok) {
    const detail = payload.errors && payload.errors[0] && payload.errors[0].message
      ? payload.errors[0].message
      : (payload.raw || raw).slice(0, 700);
    throw new Error('Asana API ' + (options.method || 'GET') + ' ' + path +
      ' failed (' + response.status + '): ' + detail);
  }
  return payload;
}

async function listProjectTasks() {
  const tasks = [];
  let offset = null;
  do {
    const query = new URLSearchParams({
      limit: '100',
      opt_fields: 'gid,name,completed,permalink_url',
    });
    if (offset) query.set('offset', offset);
    const payload = await asanaRequest('/projects/' + PROJECT_GID + '/tasks?' + query.toString());
    tasks.push(...(payload.data || []));
    offset = payload.next_page && payload.next_page.offset ? payload.next_page.offset : null;
  } while (offset);
  return tasks;
}

async function getTask(taskGid) {
  const query = new URLSearchParams({
    opt_fields: 'gid,name,completed,permalink_url,memberships.project.gid',
  });
  const payload = await asanaRequest('/tasks/' + encodeURIComponent(taskGid) + '?' + query.toString());
  return payload.data;
}

function belongsToProject(task) {
  return Array.isArray(task.memberships) &&
    task.memberships.some((membership) =>
      membership.project && membership.project.gid === PROJECT_GID
    );
}

async function findMatchedTasks(references, includeCompleted = false) {
  const projectTasks = await listProjectTasks();
  const matched = new Map();

  for (const taskGid of references.taskGids) {
    let task = projectTasks.find((candidate) => candidate.gid === taskGid);
    if (!task) {
      task = await getTask(taskGid);
      if (!belongsToProject(task)) {
        log('Ignoring URL task ' + taskGid + ': it is not in the configured Asana project.');
        continue;
      }
    }
    matched.set(task.gid, task);
  }

  for (const tagKey of references.tags) {
    const tag = TAG_BY_KEY.get(tagKey);
    const matchingTasks = projectTasks.filter((task) =>
      (includeCompleted || task.completed !== true) &&
      tag.prefix.test(String(task.name || ''))
    );
    for (const task of matchingTasks) matched.set(task.gid, task);
    log('Tag ' + tag.label + ': found ' + matchingTasks.length +
      ' incomplete matching task(s).');
  }
  return [...matched.values()];
}

async function storyContainsMarker(taskGid, marker) {
  let offset = null;
  do {
    const query = new URLSearchParams({ limit: '100', opt_fields: 'text' });
    if (offset) query.set('offset', offset);
    const payload = await asanaRequest('/tasks/' + taskGid + '/stories?' + query.toString());
    const stories = payload.data || [];
    if (stories.some((story) => String(story.text || '').includes(marker))) return true;
    offset = payload.next_page && payload.next_page.offset ? payload.next_page.offset : null;
  } while (offset);
  return false;
}

async function applyTaskUpdate(task, action, context) {
  const statusOptionGid = STATUS_OPTIONS[action];
  const marker = '<!-- royal-lab-checklist-sync:' + task.gid + ':' + context.eventKey + ' -->';

  if (action !== 'done' && task.completed === true) {
    log('SKIP completed task ' + task.gid + ' — ' + task.name +
      ' (not reopening it for an in-progress/review event).');
    return;
  }
  if (context.dryRun) {
    log('DRY RUN: would update ' + task.gid + ' — ' + task.name +
      ' => ' + action + (action === 'done' ? ', complete, move to Completed, add audit comment' : '.'));
    return;
  }

  const updateData = {
    custom_fields: { [BUILD_STATUS_FIELD_GID]: statusOptionGid },
  };
  if (action === 'done') updateData.completed = true;
  await asanaRequest('/tasks/' + task.gid, { method: 'PUT', data: updateData });
  log('Updated ' + task.gid + ' — ' + task.name + ' => ' + action + '.');

  if (action === 'done') {
    await asanaRequest('/sections/' + COMPLETED_SECTION_GID + '/addTask', {
      method: 'POST',
      data: { task: task.gid },
    });
    log('Moved ' + task.gid + ' — ' + task.name + ' to Completed.');

    if (await storyContainsMarker(task.gid, marker)) {
      log('Audit comment already exists for ' + task.gid + ' and event ' + context.eventKey + '; not duplicating it.');
    } else {
      const comment = 'Marked Done by GitHub synchronization.\n' +
        'Commit: ' + (context.sha || 'not supplied') + '\n' +
        'Reference: ' + (context.referenceUrl || 'GitHub Actions workflow run') + '\n' +
        marker;
      await asanaRequest('/tasks/' + task.gid + '/stories', {
        method: 'POST',
        data: { text: comment },
      });
      log('Added completion audit comment to ' + task.gid + ' — ' + task.name + '.');
    }
  }
}

function resolveAction() {
  const eventName = process.env.GITHUB_EVENT_NAME || '';
  const eventAction = process.env.GITHUB_EVENT_ACTION || '';

  if (eventName === 'workflow_dispatch') {
    const action = String(process.env.WORKFLOW_ACTION || '').trim();
    if (!['in_progress', 'in_review', 'done'].includes(action)) {
      throw new Error('workflow_dispatch action must be in_progress, in_review, or done.');
    }
    return action;
  }
  if (eventName === 'pull_request') {
    if (eventAction === 'closed') {
      if (!envBool('PR_MERGED')) {
        log('PR closed without a merge; leaving Asana tasks unchanged.');
        return null;
      }
      return 'done';
    }
    if (eventAction === 'converted_to_draft') return 'in_progress';
    if (eventAction === 'ready_for_review') return 'in_review';
    if (['opened', 'reopened', 'edited', 'synchronize'].includes(eventAction)) {
      return envBool('PR_DRAFT') ? 'in_progress' : 'in_review';
    }
    log('Ignoring pull_request action: ' + eventAction);
    return null;
  }
  if (eventName === 'push') return 'done';
  log('Unsupported event ' + eventName + '; nothing to synchronize.');
  return null;
}

async function main() {
  const action = resolveAction();
  if (!action) return;

  const eventName = process.env.GITHUB_EVENT_NAME || '';
  const commitMessages = eventName === 'pull_request'
    ? await githubPullRequestCommitMessages()
    : parseJsonArray(process.env.PUSH_COMMIT_MESSAGES, 'PUSH_COMMIT_MESSAGES');

  const texts = [
    process.env.PR_TITLE || '',
    process.env.PR_BODY || '',
    process.env.WORKFLOW_TASK_REF || '',
    process.env.HEAD_COMMIT_MESSAGE || '',
    ...commitMessages,
  ];
  const references = extractReferences(texts);

  if (references.taskGids.size === 0 && references.tags.size === 0) {
    log('No supported Asana task URLs or milestone tags found in the PR text, commit messages, or manual task_ref. Exiting successfully.');
    return;
  }

  const token = String(process.env.ASANA_PAT || '').trim();
  if (!token) {
    throw new Error(
      'ASANA_PAT is missing. Add your Asana Personal Access Token under ' +
      'GitHub repository Settings > Secrets and variables > Actions > New repository secret, ' +
      'using the exact name ASANA_PAT.'
    );
  }

  const includeCompletedForManualDone =
    eventName === 'workflow_dispatch' && action === 'done';
  const tasks = await findMatchedTasks(references, includeCompletedForManualDone);
  if (includeCompletedForManualDone) {
    log('Manual Done backfill: tag matching includes tasks already marked complete in Asana.');
  }
  if (tasks.length === 0) {
    log('No tasks matched the supplied URLs/tags in project ' + PROJECT_GID + '. Exiting successfully.');
    return;
  }

  log('Matched ' + tasks.length + ' task(s) in project ' + PROJECT_GID + ':');
  for (const task of tasks) {
    log('MATCH gid=' + task.gid + ' | name=' + task.name +
      ' | completed=' + String(task.completed === true));
  }

  const sha = eventName === 'workflow_dispatch'
    ? ''
    : (action === 'done'
      ? (process.env.PR_MERGE_COMMIT_SHA || process.env.PUSH_AFTER || process.env.GITHUB_SHA || '')
      : (process.env.GITHUB_SHA || ''));
  const prUrl = process.env.PR_HTML_URL || '';
  const repo = process.env.GITHUB_REPOSITORY || '';
  const runUrl = (process.env.GITHUB_SERVER_URL || 'https://github.com') + '/' + repo +
    '/actions/runs/' + (process.env.GITHUB_RUN_ID || '');
  const referenceUrl = prUrl || runUrl;
  const eventKey = eventName === 'workflow_dispatch'
    ? 'manual-' + action
    : (sha ? 'sha-' + sha : 'run-' + (process.env.GITHUB_RUN_ID || 'manual'));
  const context = {
    dryRun: eventName === 'workflow_dispatch' && envBool('WORKFLOW_DRY_RUN'),
    sha,
    referenceUrl,
    eventKey,
  };

  if (context.dryRun) log('Dry-run mode enabled; no Asana changes will be made.');
  for (const task of tasks) await applyTaskUpdate(task, action, context);
  log('Synchronization finished.');
}

main().catch((error) => {
  console.error(LOG + ' ERROR: ' + error.message);
  process.exitCode = 1;
});
