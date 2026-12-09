import type { LoginResultStatus } from '../../core/types';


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
  readonly values: Readonly<Record<LoginField, string>>;
  readonly fieldErrors: Readonly<Partial<Record<LoginField, LoginErrorCode>>>;
  readonly formError: LoginErrorCode | null;
  readonly associatedFields: readonly LoginField[];
  readonly showTwoFactor: boolean;
  readonly revision: number;
  readonly submissionId: number | null;
  readonly submissionRevision: number | null;
  readonly focusIntent: LoginField | null;
  readonly result: LoginResultStatus | null;
}

export interface LoginSubmission {
  readonly state: LoginMachineState;
  readonly credentials: LoginCredentials | null;
}

const EMPTY_VALUES: Readonly<Record<LoginField, string>> = {
  username: '',
  password: '',
  twoFactorCode: '',
};

export function createLoginState(): LoginMachineState {
  return {
    values: EMPTY_VALUES,
    fieldErrors: {},
    formError: null,
    associatedFields: [],
    showTwoFactor: false,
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
  if (state.submissionId !== null) return { state, credentials: null };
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
        focusIntent: missing,
        result: null,
      },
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
      submissionId: ticket,
      submissionRevision: state.revision,
      focusIntent: null,
      result: null,
    },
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
  result: LoginResultStatus | null,
): LoginMachineState {
  if (state.submissionId !== ticket) return state;
  const settled = {
    ...state,
    submissionId: null,
    submissionRevision: null,
    result,
  };
  if (!result || state.revision !== state.submissionRevision && result !== 'success') return { ...settled, result: null };
  // The accepted submission cleared errors and focus intent before either reply.
  switch (result) {
    case 'success':
      return settled;
    case '2fa_required':
      return { ...settled, showTwoFactor: true, focusIntent: 'twoFactorCode' };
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
