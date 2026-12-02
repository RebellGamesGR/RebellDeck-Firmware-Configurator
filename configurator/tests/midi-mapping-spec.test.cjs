#!/usr/bin/env node
// Guards the two-sided MIDI mapping contract:
//   schema/rebelldeck.schema.json  -> what the firmware generator accepts
//   src/renderer/src/lib/midi-mapping-spec.json -> what the editor renders
//
// If the editor can offer a message type, field or range the schema rejects, a
// user builds a config the generator refuses with "Additional properties are not
// allowed" — that shipped once, so this test exists to keep the two in step.

const fs = require('fs');
const path = require('path');

const schemaPath = path.resolve(__dirname, '../../schema/rebelldeck.schema.json');
const specPath = path.resolve(__dirname, '../src/renderer/src/lib/midi-mapping-spec.json');

const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));

const mappingSchema = schema.properties.midi.properties.mappings;
const schemaGroups = mappingSchema.properties;
const requiredGroups = mappingSchema.required || [];

const errors = [];
const notes = [];
const fail = (msg) => errors.push(msg);

// Derived automatically by the editor, never part of the per-group spec.
const DERIVED_FIELDS = new Set(['channel', 'type']);

const specGroups = new Set();

for (const group of spec.groups) {
  const name = group.group;
  if (specGroups.has(name)) {
    fail(`${name}: duplicated in the spec`);
    continue;
  }
  specGroups.add(name);

  const groupSchema = schemaGroups[name];
  if (!groupSchema) {
    fail(`${name}: not in schema — the generator would reject this field entirely`);
    continue;
  }

  // 1. Message types offered must be a subset of the schema enum.
  const typeEnum = groupSchema.properties.type?.enum;
  if (!typeEnum) {
    fail(`${name}: schema has no type enum`);
  } else {
    if (!group.types.length) fail(`${name}: spec offers no message type`);
    for (const t of group.types) {
      if (!typeEnum.includes(t)) {
        fail(`${name}: offers type "${t}" but the schema allows only ${typeEnum.join(', ')}`);
      }
    }
  }

  // 2. Fields must exist with matching integer bounds.
  const coveredFields = new Set(DERIVED_FIELDS);
  for (const f of group.fields) {
    coveredFields.add(f.field);
    const fieldSchema = groupSchema.properties[f.field];
    if (!fieldSchema) {
      fail(`${name}.${f.field}: not in schema — writing it produces an invalid config`);
      continue;
    }
    if (fieldSchema.type !== 'integer') {
      fail(`${name}.${f.field}: schema type is ${fieldSchema.type}, expected integer`);
    }
    if (fieldSchema.minimum !== f.min) {
      fail(`${name}.${f.field}: spec min ${f.min} but schema min ${fieldSchema.minimum}`);
    }
    if (fieldSchema.maximum !== f.max) {
      fail(`${name}.${f.field}: spec max ${f.max} but schema max ${fieldSchema.maximum}`);
    }
  }

  // 3. Boolean flags must exist and be booleans.
  for (const flag of group.flags) {
    coveredFields.add(flag.field);
    const fieldSchema = groupSchema.properties[flag.field];
    if (!fieldSchema) {
      fail(`${name}.${flag.field}: not in schema`);
      continue;
    }
    if (fieldSchema.type !== 'boolean') {
      fail(`${name}.${flag.field}: schema type is ${fieldSchema.type}, expected boolean`);
    }
  }

  // 4. Every required property must still be written by the editor, otherwise the
  //    default config survives by luck and a group can silently lose a field.
  for (const req of groupSchema.required || []) {
    if (!coveredFields.has(req)) {
      fail(`${name}.${req}: required by the schema but the editor never writes it`);
    }
  }

  // 5. additionalProperties:false means the editor must never invent a field.
  if (groupSchema.additionalProperties === false) {
    for (const f of group.fields) {
      if (!Object.prototype.hasOwnProperty.call(groupSchema.properties, f.field)) {
        fail(`${name}.${f.field}: schema forbids additional properties`);
      }
    }
  }

  notes.push(`${name}: ${group.types.join('|')} -> ${group.fields.map((f) => f.field).join('+')}`);
}

// 6. No schema group may be missing from the editor.
for (const name of Object.keys(schemaGroups)) {
  if (!specGroups.has(name)) fail(`${name}: in schema but the editor has no control for it`);
}
for (const name of requiredGroups) {
  if (!specGroups.has(name)) fail(`${name}: required by schema but the editor has no control for it`);
}

if (errors.length) {
  console.error('MIDI-MAPPING-SPEC TEST: FAIL');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`groups checked: ${spec.groups.length}`);
for (const n of notes) console.log(`  ${n}`);
console.log('MIDI-MAPPING-SPEC TEST: PASS');
