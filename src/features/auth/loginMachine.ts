import type { LoginResultStatus } from '../../core/types';


let nextPresentationId = 0;
let nextSubmissionId = 0;
export type LoginField = 'username' | 'password' | 'twoFactorCode';
export type LoginErrorCode =
  | 'username_required'
  | 'password_required'
  | 'two_factor_required'
  | Exclude<LoginResultStatus, 'success' | '2fa_required'>;

export interface LoginCredentials {
  readonly username: string;
  readonly password: string;
  readonly twoFactorCode?: string;
}

export interface LoginMachineState {
  readonly presentationId: number;
  readonly values: Readonly<Record<LoginField, string>>;
  readonly fieldErrors: Readonly<Partial<Record<LoginField, LoginErrorCode>>>;
  readonly formError: LoginErrorCode | null;
  readonly associatedFields: readonly LoginField[];
  readonly showTwoFactor: boolean;
  readonly submitting: boolean;
  readonly attempted: boolean;
  readonly revision: number;
  readonly submissionId: number | null;
  readonly submissionRevision: number | null;
  readonly focusIntent: LoginField | null;
  readonly result: LoginResultStatus | null;
}

export interface LoginSubmission {
  readonly state: LoginMachineState;
  readonly accepted: boolean;
  readonly ticket: number | null;
  readonly credentials: LoginCredentials | null;
}

const EMPTY_VALUES: Readonly<Record<LoginField, string>> = {
  username: '',
  password: '',
  twoFactorCode: '',
};

export function createLoginState(): LoginMachineState {
  const presentationId = ++nextPresentationId;
  return {
    presentationId,
    values: EMPTY_VALUES,
    fieldErrors: {},
    formError: null,
    associatedFields: [],
    showTwoFactor: false,
    submitting: false,
    attempted: false,
    revision: 0,
    submissionId: null,
    submissionRevision: null,
    focusIntent: null,
    result: null,
  };
}

export function editLoginField(
  state: LoginMachineState,
  field: LoginField,
  value: string,
): LoginMachineState {
  const clearsAssociatedError = state.associatedFields.length === 0 || state.associatedFields.includes(field);
  const fieldErrors = { ...state.fieldErrors };
  delete fieldErrors[field];
  if (clearsAssociatedError) {
    for (const associated of state.associatedFields) delete fieldErrors[associated];
  }
  return {
    ...state,
    values: { ...state.values, [field]: value },
    fieldErrors,
    formError: clearsAssociatedError ? null : state.formError,
    associatedFields: clearsAssociatedError ? [] : state.associatedFields,
    revision: state.revision + 1,
    focusIntent: null,
    result: clearsAssociatedError ? null : state.result,
  };
}

export function beginLoginSubmission(state: LoginMachineState): LoginSubmission {
  if (state.submitting) {
    return { state, accepted: false, ticket: null, credentials: null };
  }
  const fieldErrors: Partial<Record<LoginField, LoginErrorCode>> = {};
  if (!state.values.username.trim()) fieldErrors.username = 'username_required';
  if (!state.values.password) fieldErrors.password = 'password_required';
  if (state.showTwoFactor && !state.values.twoFactorCode.trim()) {
    fieldErrors.twoFactorCode = 'two_factor_required';
  }
  const missing = (['username', 'password', 'twoFactorCode'] as const)
    .find((field) => fieldErrors[field] !== undefined) ?? null;
  if (missing) {
    return {
      state: {
        ...state,
        fieldErrors,
        formError: null,
        associatedFields: [],
        attempted: true,
        focusIntent: missing,
        result: null,
      },
      accepted: false,
      ticket: null,
      credentials: null,
    };
  }
  const ticket = ++nextSubmissionId;
  const twoFactorCode = state.values.twoFactorCode.trim();
  return {
    state: {
      ...state,
      fieldErrors: {},
      formError: null,
      associatedFields: [],
      submitting: true,
      attempted: true,
      submissionId: ticket,
      submissionRevision: state.revision,
      focusIntent: null,
      result: null,
    },
    accepted: true,
    ticket,
    credentials: {
      username: state.values.username.trim(),
      password: state.values.password,
      ...(state.showTwoFactor && twoFactorCode ? { twoFactorCode } : {}),
    },
  };
}

export function resolveLoginSubmission(
  state: LoginMachineState,
  ticket: number,
  result: LoginResultStatus,
): LoginMachineState {
  if (!state.submitting || state.submissionId !== ticket) return state;
  const settled = {
    ...state,
    submitting: false,
    submissionId: null,
    submissionRevision: null,
    result,
  };
  if (state.revision !== state.submissionRevision) return { ...settled, result: null };
  switch (result) {
    case 'success':
      return { ...settled, fieldErrors: {}, formError: null, associatedFields: [], focusIntent: null };
    case '2fa_required':
      return {
        ...settled,
        showTwoFactor: true,
        fieldErrors: {},
        formError: null,
        associatedFields: [],
        focusIntent: 'twoFactorCode',
      };
    case '2fa_invalid':
      return withResultError(settled, result, ['twoFactorCode'], true);
    case 'invalid_credentials':
      return withResultError(settled, result, ['username', 'password']);
    case 'password_disabled':
    case 'rate_limited':
    case 'timeout':
    case 'server_error':
    case 'network_error':
    case 'protocol_error':
      return withResultError(settled, result, []);
  }
}

export function consumeLoginFocus(state: LoginMachineState): LoginMachineState {
  return state.focusIntent === null ? state : { ...state, focusIntent: null };
}

function withResultError(
  state: LoginMachineState,
  error: LoginErrorCode,
  fields: readonly LoginField[],
  showTwoFactor = state.showTwoFactor,
): LoginMachineState {
  return {
    ...state,
    showTwoFactor,
    fieldErrors: Object.fromEntries(fields.map((field) => [field, error])),
    formError: error,
    associatedFields: fields,
    focusIntent: showTwoFactor && fields.includes('twoFactorCode') ? 'twoFactorCode' : null,
  };
}
