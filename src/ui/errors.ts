import { t } from '../core/i18n'
import { SignError } from '../core/identity'
import { ContactError, SecretError } from '../core/text'

/** Message for the user. `otherwise` is used for unknown errors. */
export function explain(error: unknown, otherwise: string): string {
  if (error instanceof SecretError) return t('secretInText')
  if (error instanceof ContactError) return t('contactInText')
  if (error instanceof SignError) return t('signFailed')
  return otherwise
}
