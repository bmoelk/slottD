import type { ModelPack } from '../types.js';
import {
  validateRequiredFields,
  validateUrlFormat,
  composeHooks,
} from '../hooks/builtins.js';

export const docsPack: ModelPack = {
  name: '@slottd/pack-docs',
  author: '@slottd',
  version: '1.0.0',
  collections: {
    error_codes: {
      name: 'error_codes',
      displayName: 'Error Code Reference',
      icon: '🚨',
      description:
        'Canonical error code catalog for developer platforms, CLIs, APIs, and distributed services',
      schemaVersion: 1,
      fields: [
        { name: 'code', type: 'TEXT', widget: 'text', label: 'Error Code (e.g. SC-CFG-0001)', required: true },
        { name: 'slug', type: 'TEXT', widget: 'slug', label: 'Anchor / URL Slug (lowercase code)', required: true },
        { name: 'service', type: 'TEXT', widget: 'text', label: 'Service Identifier (e.g. spectragql)', required: true },
        { name: 'serviceLabel', type: 'TEXT', widget: 'text', label: 'Service Display Name', required: true },
        { name: 'category', type: 'TEXT', widget: 'text', label: 'Category (e.g. CFG, AUTH, NET)' },
        { name: 'stage', type: 'TEXT', widget: 'text', label: 'Stage / HTTP Status', required: true },
        {
          name: 'severity',
          type: 'TEXT',
          widget: 'select',
          label: 'Severity',
          options: [
            { label: 'Error', value: 'error' },
            { label: 'Warning', value: 'warning' },
            { label: 'Fatal', value: 'fatal' },
          ],
          defaultValue: 'error',
        },
        { name: 'title', type: 'TEXT', widget: 'text', label: 'Error Title', required: true },
        { name: 'nature', type: 'TEXT', widget: 'textarea', label: 'Nature of the Error', required: true },
        { name: 'causes', type: 'TEXT', widget: 'textarea', label: 'Common Causes (JSON array of strings)', required: true },
        { name: 'remedies', type: 'TEXT', widget: 'textarea', label: 'Recommended Remedies (JSON array of strings)', required: true },
        { name: 'verification', type: 'TEXT', widget: 'textarea', label: 'Verification Steps', required: true },
        { name: 'related', type: 'TEXT', widget: 'textarea', label: 'Related Error Codes (JSON array of codes)' },
        { name: 'canonicalBaseUrl', type: 'TEXT', widget: 'text', label: 'Canonical Site Base URL (e.g. https://spectragql.dev)' },
        { name: 'canonicalPath', type: 'TEXT', widget: 'text', label: 'Canonical Doc Path (default /docs/errors)' },
        { name: 'deprecatedBy', type: 'TEXT', widget: 'text', label: 'Deprecated By (Replacement Error Code)' },
        { name: 'repoDocUrl', type: 'TEXT', widget: 'text', label: 'Source Repo Doc URL' },
        { name: 'order', type: 'INTEGER', widget: 'number', label: 'Display Order', defaultValue: 10 },
      ],
      hooks: {
        beforeCreate: composeHooks(
          validateRequiredFields([
            'code',
            'slug',
            'service',
            'serviceLabel',
            'stage',
            'title',
            'nature',
            'causes',
            'remedies',
            'verification',
          ]),
          validateUrlFormat(['canonicalBaseUrl', 'repoDocUrl'], { allowAbsolute: true })
        ),
        beforeUpdate: composeHooks(
          validateUrlFormat(['canonicalBaseUrl', 'repoDocUrl'], { allowAbsolute: true })
        ),
      },
    },
  },
};
