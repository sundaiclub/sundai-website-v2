import type {
  JsonObject,
  JsonValue,
  TemplateFieldDefinition,
} from '@/types/event-management';
import type {
  LumaGuest,
  LumaRegistrationAnswer,
  LumaRegistrationQuestion,
} from '@/lib/lumaClient';

/**
 * Luma collects the guest's name, email, and phone number itself, so these
 * site-required questions are not sent as registration questions.
 */
const LUMA_NATIVE_FIELD_IDS = new Set(['name', 'email', 'phoneNumber']);

/** Converts application questions to Luma registration questions. */
export function toLumaRegistrationQuestions(
  fields: readonly TemplateFieldDefinition[]
): LumaRegistrationQuestion[] {
  return fields
    .filter(field => !LUMA_NATIVE_FIELD_IDS.has(field.id))
    .map(field => {
      const base = {
        id: field.id,
        label: field.label,
        required: field.required,
      };
      switch (field.type) {
        case 'TEXTAREA':
          return { ...base, question_type: 'text', multiline: true };
        case 'URL':
          return { ...base, question_type: 'url' };
        case 'PHONE':
          return { ...base, question_type: 'phone-number' };
        case 'CHECKBOX':
          return { ...base, question_type: 'agree-check' };
        case 'SELECT':
        case 'MULTI_SELECT':
          return {
            ...base,
            question_type: 'select',
            options: (field.options ?? []).map(option => option.label),
            multiple: field.type === 'MULTI_SELECT',
          };
        default:
          // EMAIL, NUMBER, DATE, and DATETIME have no Luma equivalent.
          return { ...base, question_type: 'text' };
      }
    });
}

function comparableLabel(label: string | null | undefined): string {
  return (label ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function optionValue(field: TemplateFieldDefinition, label: string): string {
  return (
    field.options?.find(
      option =>
        option.label === label ||
        option.value === label ||
        comparableLabel(option.label) === comparableLabel(label)
    )?.value ?? label
  );
}

function answerText(answer: LumaRegistrationAnswer): string | null {
  const value = answer.value;
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    const parts = value.filter(item => typeof item === 'string' && item.trim());
    return parts.length ? parts.join(', ') : null;
  }
  if (typeof value === 'object') {
    // Luma "company" answers: { company, job_title }.
    const company = value as { company?: unknown; job_title?: unknown };
    const parts = [company.company, company.job_title].filter(
      (part): part is string => typeof part === 'string' && !!part.trim()
    );
    return parts.length ? parts.join(', ') : null;
  }
  return null;
}

function answerForField(
  field: TemplateFieldDefinition,
  answer: LumaRegistrationAnswer
): JsonValue | null {
  const value = answer.value;
  switch (field.type) {
    case 'CHECKBOX':
      return value === true || value === 'true';
    case 'MULTI_SELECT': {
      const labels = Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string')
        : typeof value === 'string' && value
          ? [value]
          : [];
      return labels.length
        ? labels.map(label => optionValue(field, label))
        : null;
    }
    case 'SELECT': {
      const label = Array.isArray(value) ? value[0] : value;
      return typeof label === 'string' && label
        ? optionValue(field, label)
        : null;
    }
    case 'NUMBER': {
      const text = answerText(answer);
      const number = text === null ? NaN : Number(text);
      return Number.isFinite(number) ? number : text;
    }
    default:
      return answerText(answer);
  }
}

export function lumaGuestName(guest: LumaGuest): string | null {
  const fullName =
    guest.user_name?.trim() ||
    [guest.user_first_name, guest.user_last_name]
      .map(part => part?.trim())
      .filter(Boolean)
      .join(' ');
  return fullName || null;
}

/**
 * Builds a registration's answers and template snapshot from a Luma guest.
 * Luma answers match application questions by question ID, or by label when
 * Luma assigned its own IDs. Answers to questions that exist only in Luma are
 * kept as extra text fields so organizers still see them.
 */
export function lumaGuestApplication(
  guest: LumaGuest,
  templateFields: readonly TemplateFieldDefinition[]
): { answers: JsonObject; snapshot: TemplateFieldDefinition[] } {
  const answers: JsonObject = { email: guest.user_email.trim().toLowerCase() };
  const name = lumaGuestName(guest);
  if (name) answers.name = name;
  if (guest.phone_number?.trim())
    answers.phoneNumber = guest.phone_number.trim();

  const fieldsById = new Map(templateFields.map(field => [field.id, field]));
  const fieldsByLabel = new Map(
    templateFields.map(field => [comparableLabel(field.label), field])
  );
  const extraFields: TemplateFieldDefinition[] = [];
  const nextOrder =
    templateFields.reduce(
      (highest, field) => Math.max(highest, field.order ?? 0),
      0
    ) + 1;

  (guest.registration_answers ?? []).forEach((answer, index) => {
    const field =
      (answer.question_id ? fieldsById.get(answer.question_id) : undefined) ??
      fieldsByLabel.get(comparableLabel(answer.label));
    if (field && !LUMA_NATIVE_FIELD_IDS.has(field.id)) {
      const value = answerForField(field, answer);
      if (value !== null) answers[field.id] = value;
      return;
    }
    if (field) return;

    const text = answerText(answer);
    if (text === null) return;
    const id = `luma_${answer.question_id || index}`;
    if (fieldsById.has(id) || extraFields.some(extra => extra.id === id))
      return;
    extraFields.push({
      id,
      label: answer.label?.trim() || 'Luma question',
      type: text.length > 200 ? 'TEXTAREA' : 'TEXT',
      required: false,
      order: nextOrder + extraFields.length,
    });
    answers[id] = text;
  });

  return {
    answers,
    snapshot: [...templateFields.map(field => ({ ...field })), ...extraFields],
  };
}
