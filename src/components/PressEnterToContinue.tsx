import { c as _c } from "react-compiler-runtime";
import { Text } from '../ink.js';
import { getUiLocale } from '../i18n/locale.js'
export function PressEnterToContinue() {
  const $ = _c(2);
  const usePt = getUiLocale() === 'pt'
  let t0;
  if ($[0] !== usePt) {
    t0 = (
      <Text color="permission">
        {usePt ? 'Pressione ' : 'Press '}
        <Text bold={true}>Enter</Text>
        {usePt ? ' para continuar…' : ' to continue…'}
      </Text>
    );
    $[0] = usePt;
    $[1] = t0;
  } else {
    t0 = $[1];
  }
  return t0;
}
