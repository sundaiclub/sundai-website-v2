import {
  lumaGuestApplication,
  toLumaRegistrationQuestions,
} from '@/lib/lumaQuestions';
import type { LumaGuest } from '@/lib/lumaClient';
import type { TemplateFieldDefinition } from '@/types/event-management';

const fields: TemplateFieldDefinition[] = [
  {
    id: 'name',
    label: 'Full legal name',
    type: 'TEXT',
    required: true,
    siteRequired: true,
    order: 0,
  },
  {
    id: 'email',
    label: 'Email',
    type: 'EMAIL',
    required: true,
    siteRequired: true,
    order: 1,
  },
  {
    id: 'phoneNumber',
    label: 'Phone number',
    type: 'PHONE',
    required: true,
    siteRequired: true,
    order: 2,
  },
  {
    id: 'githubUrl',
    label: 'GitHub profile',
    type: 'URL',
    required: false,
    order: 3,
  },
  {
    id: 'why',
    label: 'Why do you want to come?',
    type: 'TEXTAREA',
    required: true,
    order: 4,
  },
  {
    id: 'role',
    label: 'Role',
    type: 'SELECT',
    required: true,
    options: [
      { label: 'Engineer', value: 'ENGINEER' },
      { label: 'Designer', value: 'DESIGNER' },
    ],
    order: 5,
  },
  {
    id: 'stack',
    label: 'Stack',
    type: 'MULTI_SELECT',
    required: false,
    options: [
      { label: 'Python', value: 'python' },
      { label: 'TypeScript', value: 'ts' },
    ],
    order: 6,
  },
  {
    id: 'photoConsent',
    label: 'I agree to be photographed',
    type: 'CHECKBOX',
    required: false,
    order: 7,
  },
  {
    id: 'years',
    label: 'Years coding',
    type: 'NUMBER',
    required: false,
    order: 8,
  },
];

function guest(overrides: Partial<LumaGuest> = {}): LumaGuest {
  return {
    id: 'gst-1',
    user_email: ' Ada@Example.COM ',
    user_name: 'Ada Lovelace',
    phone_number: '+16175550100',
    approval_status: 'pending_approval',
    registration_answers: [],
    ...overrides,
  };
}

describe('toLumaRegistrationQuestions', () => {
  it('maps application questions to Luma question types and skips fields Luma collects itself', () => {
    expect(toLumaRegistrationQuestions(fields)).toEqual([
      {
        id: 'githubUrl',
        label: 'GitHub profile',
        required: false,
        question_type: 'url',
      },
      {
        id: 'why',
        label: 'Why do you want to come?',
        required: true,
        question_type: 'text',
        multiline: true,
      },
      {
        id: 'role',
        label: 'Role',
        required: true,
        question_type: 'select',
        options: ['Engineer', 'Designer'],
        multiple: false,
      },
      {
        id: 'stack',
        label: 'Stack',
        required: false,
        question_type: 'select',
        options: ['Python', 'TypeScript'],
        multiple: true,
      },
      {
        id: 'photoConsent',
        label: 'I agree to be photographed',
        required: false,
        question_type: 'agree-check',
      },
      {
        id: 'years',
        label: 'Years coding',
        required: false,
        question_type: 'text',
      },
    ]);
  });
});

describe('lumaGuestApplication', () => {
  it('fills profile answers from the Luma guest', () => {
    const { answers } = lumaGuestApplication(guest(), fields);
    expect(answers).toMatchObject({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      phoneNumber: '+16175550100',
    });
  });

  it('matches answers by question ID and converts option labels to option values', () => {
    const { answers, snapshot } = lumaGuestApplication(
      guest({
        registration_answers: [
          {
            question_id: 'githubUrl',
            label: 'GitHub profile',
            question_type: 'url',
            value: 'https://github.com/ada',
          },
          {
            question_id: 'role',
            label: 'Role',
            question_type: 'select',
            value: 'Designer',
          },
          {
            question_id: 'stack',
            label: 'Stack',
            question_type: 'select',
            value: ['Python', 'TypeScript'],
          },
          {
            question_id: 'photoConsent',
            label: 'I agree to be photographed',
            question_type: 'agree-check',
            value: true,
          },
          {
            question_id: 'years',
            label: 'Years coding',
            question_type: 'text',
            value: '7',
          },
        ],
      }),
      fields
    );
    expect(answers).toMatchObject({
      githubUrl: 'https://github.com/ada',
      role: 'DESIGNER',
      stack: ['python', 'ts'],
      photoConsent: true,
      years: 7,
    });
    expect(snapshot.map(field => field.id)).toEqual(
      fields.map(field => field.id)
    );
  });

  it('matches by label when Luma assigned its own question IDs', () => {
    const { answers } = lumaGuestApplication(
      guest({
        registration_answers: [
          {
            question_id: 'q-luma-1',
            label: '  why do you want  to come? ',
            question_type: 'text',
            value: 'To build',
          },
        ],
      }),
      fields
    );
    expect(answers.why).toBe('To build');
  });

  it('keeps answers to Luma-only questions as extra text fields', () => {
    const { answers, snapshot } = lumaGuestApplication(
      guest({
        registration_answers: [
          {
            question_id: 'q-company',
            label: 'Company',
            question_type: 'company',
            value: { company: 'Analytical Engines', job_title: 'Engineer' },
          },
          {
            question_id: 'q-empty',
            label: 'Empty',
            question_type: 'text',
            value: '',
          },
        ],
      }),
      fields
    );
    expect(answers['luma_q-company']).toBe('Analytical Engines, Engineer');
    expect(snapshot.at(-1)).toMatchObject({
      id: 'luma_q-company',
      label: 'Company',
      type: 'TEXT',
      required: false,
    });
    expect(snapshot.some(field => field.label === 'Empty')).toBe(false);
  });

  it('never lets a Luma answer replace the name, email, or phone number', () => {
    const { answers } = lumaGuestApplication(
      guest({
        registration_answers: [
          {
            question_id: 'email',
            label: 'Email',
            question_type: 'text',
            value: 'other@example.com',
          },
        ],
      }),
      fields
    );
    expect(answers.email).toBe('ada@example.com');
  });
});
