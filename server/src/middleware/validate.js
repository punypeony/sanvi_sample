import { z } from 'zod';
import { HttpError } from '../utils/httpError.js';

function legacyIssueMessage(issue) {
  if (issue.code === 'too_small' || issue.code === 'too_big') {
    const direction = issue.code === 'too_small' ? 'at least' : 'at most';
    if (issue.origin === 'string') {
      const limit = issue.code === 'too_small' ? issue.minimum : issue.maximum;
      return `String must contain ${direction} ${limit} character(s)`;
    }
    if (issue.origin === 'array') {
      const limit = issue.code === 'too_small' ? issue.minimum : issue.maximum;
      return `Array must contain ${direction} ${limit} element(s)`;
    }
    if (issue.origin === 'number') {
      const limit = issue.code === 'too_small' ? issue.minimum : issue.maximum;
      if (issue.code === 'too_small') return `Number must be ${issue.inclusive ? 'greater than or equal to' : 'greater than'} ${limit}`;
      return `Number must be ${issue.inclusive ? 'less than or equal to' : 'less than'} ${limit}`;
    }
  }

  if (issue.code === 'invalid_type') {
    const received = issue.input === undefined ? 'undefined'
      : issue.input === null ? 'null'
        : Array.isArray(issue.input) ? 'array'
          : typeof issue.input === 'number' && !Number.isInteger(issue.input) ? 'float'
            : typeof issue.input;
    const expected = issue.expected === 'int' ? 'integer' : issue.expected;
    return `Expected ${expected}, received ${received}`;
  }

  if (issue.code === 'invalid_format') {
    if (issue.format === 'email' || issue.format === 'uuid' || issue.format === 'url') return `Invalid ${issue.format}`;
    if (issue.format === 'datetime') return 'Invalid datetime';
    if (issue.format === 'regex') return 'Invalid';
  }

  if (issue.code === 'invalid_value' && issue.values) {
    const expected = issue.values.map((value) => `'${value}'`).join(' | ');
    return `Invalid enum value. Expected ${expected}, received '${issue.input}'`;
  }

  if (issue.code === 'unrecognized_keys') {
    const labels = issue.keys.map((key) => `'${key}'`).join(', ');
    return `Unrecognized key${issue.keys.length === 1 ? '' : '(s)'} in object: ${labels}`;
  }

  return issue.message;
}

// schema parses { body, query, params }. The parsed value is req.validated.
export function validate(schema, { status = 400 } = {}) {
  return (req, res, next) => {
    const result = schema.safeParse({
      body: req.body ?? {},
      query: req.query ?? {},
      params: req.params ?? {},
    });
    if (!result.success) {
      // Zod 4 changed issue codes and default messages. Normalize its issues
      // into the existing Zod 3 flattened response contract.
      const details = z.flattenError(result.error, legacyIssueMessage);
      next(new HttpError(status, 'Invalid request', details));
      return;
    }
    req.validated = result.data;
    next();
  };
}
