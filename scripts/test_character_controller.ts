import { workflowAgentAction, arahkanAction, resolveAction } from '../src/ai/characters/characterController';
let fail = 0;
const eq = (n: string, a: unknown, b: unknown) => { if (a !== b) { fail++; console.error('FAIL', n, a, '!=', b); } else console.log('PASS', n); };
// Workflow Agent
eq('wf idle', workflowAgentAction('idle', 'idle'), 'idle');
eq('wf message_received->standby', workflowAgentAction('thinking', 'message_received'), 'standby');
eq('wf interpreting->standby', workflowAgentAction('thinking', 'interpreting'), 'standby');
eq('wf understood->standby', workflowAgentAction('thinking', 'understood'), 'standby');
eq('wf action_preview->standby', workflowAgentAction('thinking', 'action_preview'), 'standby');
eq('wf executing->attack', workflowAgentAction('thinking', 'executing'), 'attack');
eq('wf thinking (no phase) is NOT attack', workflowAgentAction('thinking'), 'standby');
eq('wf needs_clarification idle', workflowAgentAction('idle', 'needs_clarification'), 'idle');
eq('wf completed->happy(victory/idle)', workflowAgentAction('idle', 'completed'), 'happy');
eq('wf error->hurt', workflowAgentAction('idle', 'error'), 'hurt');
// Sonic Blow never emitted by any state
for (const p of ['idle','message_received','interpreting','understood','action_preview','executing','completed','needs_clarification','error'] as const)
  eq('no sonicblow for ' + p, workflowAgentAction('thinking', p) === ('sonicblow' as never), false);
// ARAHKAN
eq('ar idle', arahkanAction('idle'), 'idle');
eq('ar understanding', arahkanAction('understanding'), 'standby');
eq('ar analyzing', arahkanAction('analyzing'), 'standby');
eq('ar generating->working', arahkanAction('generating'), 'working');
eq('ar completed', arahkanAction('completed'), 'happy');
eq('ar error', arahkanAction('error'), 'hurt');
eq('ar needs_input', arahkanAction('needs_input'), 'idle');
// Asset-aware resolution (no invention)
eq('standby missing -> idle, never attack', resolveAction('standby', ['idle', 'attack']), 'idle');
eq('working missing -> standby', resolveAction('working', ['idle', 'standby']), 'standby');
eq('working missing both -> idle', resolveAction('working', ['idle', 'attack']), 'idle');
eq('sonicblow missing -> idle, not attack', resolveAction('sonicblow', ['idle', 'attack']), 'idle');
eq('happy missing -> idle', resolveAction('happy', ['idle']), 'idle');
eq('hurt present', resolveAction('hurt', ['idle', 'hurt']), 'hurt');
process.exit(fail ? 1 : 0);
