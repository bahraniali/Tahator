/**
 * The page for an address that does not exist or is not yours: the same answer for both, so nobody learns what exists.
 *
 * Rules: one plain sentence and one way back.
 * Never: says whether the record exists.
 */
import { ErrorBox } from '../Components/ui.tsx';
import { navigate } from '../lib/router.tsx';

export function NotFound(props: { message?: string }) {
  return <ErrorBox message={props.message ?? 'این صفحه پیدا نشد.'} retry={() => navigate('/')} />;
}
