import type { OperatorQuestion } from '@arco/shared';
import { AcpJsonRpcClient, AcpReplyError } from '../acp/acpJsonRpc.js';
import { openGeminiOperatorQuestion } from '../codex-appserver/operatorQuestions.js';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

export async function askGeminiQuestion(rpc: AcpJsonRpcClient, workflowId: string, sessionId: string, params: unknown): Promise<unknown> {
  if (!record(params) || params.mode !== 'form' || params.sessionId !== sessionId || typeof params.message !== 'string' || !params.message.trim() || params.message.length > 32768) {
    throw new AcpReplyError(-32602, 'Invalid Gemini question request.');
  }
  const schema = params.requestedSchema;
  if (!record(schema) || schema.type !== 'object' || !record(schema.properties)) return { action: 'decline' };
  const fields = Object.entries(schema.properties);
  if (!fields.length || fields.length > 6) return { action: 'decline' };
  const required = schema.required ?? [];
  if (!Array.isArray(required) || required.some(id => typeof id !== 'string' || !Object.hasOwn(schema.properties as object, id))) return { action: 'decline' };
  const questions: OperatorQuestion[] = [];
  const values = new Map<string, Map<string, string>>();
  for (const [id, field] of fields) {
    if (!id || id.length > 256 || Object.hasOwn(Object.prototype, id) || !record(field) || field.type !== 'string' || field.pattern !== undefined || field.format !== undefined || field.minLength !== undefined || field.maxLength !== undefined) return { action: 'decline' };
    const title = typeof field.title === 'string' ? field.title : '';
    const description = typeof field.description === 'string' ? field.description : '';
    const prompt = fields.length === 1 ? params.message : [title || id, description].filter(Boolean).join('\n');
    if (title.length > 1024 || prompt.length > 32768) return { action: 'decline' };
    const choices = field.oneOf ?? (Array.isArray(field.enum) ? field.enum.map(value => ({ const: value })) : field.enum);
    const labels = new Map<string, string>();
    if (choices !== undefined) {
      if (!Array.isArray(choices) || !choices.length || choices.length > 20) return { action: 'decline' };
      for (const choice of choices) {
        if (!record(choice) || typeof choice.const !== 'string' || !choice.const.trim() || choice.const.length > 4096) return { action: 'decline' };
        const label = typeof choice.title === 'string' ? choice.title : choice.const;
        if (!label.trim() || label.length > 4096 || labels.has(label)) return { action: 'decline' };
        labels.set(label, choice.const);
      }
      values.set(id, labels);
    }
    questions.push({ id, header: fields.length === 1 ? title : questions.length === 0 ? params.message.slice(0, 1024) : '', question: prompt,
      options: labels.size ? [...labels.keys()].map(label => ({ label, description: '' })) : undefined, allowOther: false, secret: false, optional: !required.includes(id) });
  }
  return new Promise(resolve => {
    const cancel = openGeminiOperatorQuestion(workflowId, sessionId, questions, answers => {
      rpc.off('close', onClose);
      const content = answers && Object.fromEntries(Object.entries(answers).map(([id, [answer]]) => [id, values.get(id)?.get(answer) ?? answer]));
      resolve(content ? { action: 'accept', content } : { action: 'decline' });
    });
    function onClose() {
      cancel();
      resolve({ action: 'cancel' });
    }
    rpc.once('close', onClose);
  });
}
