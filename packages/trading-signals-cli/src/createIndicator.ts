import {assertArgumentsAreRead} from './assertArgumentsAreRead.js';
import {configPositions, declaredParameterCount} from './constructorProbe.js';
import {type Indicator, findIndicator, parseArgument} from './indicators.js';

export function createIndicator(name: string, args: string[]): {create: () => Indicator; name: string} {
  const {name: exportedName, value: IndicatorConstructor} = findIndicator(name);
  /*
   * Both input flavours are tried (see runIndicator), and an indicator carries state from the
   * first attempt into the second, so each attempt needs its own instance.
   */
  const create = () => new IndicatorConstructor(...args.map(parseArgument));

  /*
   * Settings reach a constructor in an object, and anything else in that position is dropped on the
   * floor by the destructuring, leaving the defaults in place: "supertrend 14 5" and "cci 20 1" are
   * both accepted by JavaScript and both ignore what was asked for. An object in a position the
   * constructor never reads is lost the same way.
   */
  const parsed = args.map(parseArgument);

  const declared = declaredParameterCount(IndicatorConstructor);
  // Every declared position is probed, so a config the caller left out can be named too.
  const positions = configPositions(IndicatorConstructor, Number.isFinite(declared) ? declared : parsed.length);
  const settingsComeAsConfig = (positions[0]?.fields.length ?? 0) > 0;

  if (parsed.length > declared) {
    const takes = declared === 0 ? 'no arguments' : `${declared} argument${declared === 1 ? '' : 's'}`;
    // Naming the shape as well spares a second attempt when the count was not the only thing wrong.
    const first = positions[0];
    const shape =
      settingsComeAsConfig && first
        ? ` It expects one config object, for example {${first.fields.map(field => `"${field}":…`).join(', ')}}.`
        : '';
    throw new Error(`${exportedName} takes ${takes}, so "${args[declared]}" would be ignored.${shape}`);
  }
  assertArgumentsAreRead({args, exportedName, parsed, positions});

  /*
   * Indicators take their settings in whichever shape suits them (an interval, several, a config
   * object, other indicators) and do not validate them, so wrong arguments surface as an impossible
   * number of required inputs instead of a constructor error. Probing that here keeps a bad call
   * from being reported as a result.
   */
  const describe = `${exportedName} cannot run with [${args.join(', ')}]`;
  let required: number;
  try {
    required = create().getRequiredInputs();
  } catch (error) {
    /*
     * A config the caller left out arrives as undefined, and the constructor fails reading a setting
     * off it. The language's message names the setting but not the remedy, so the expected shape is
     * offered instead.
     */
    const missing = positions.slice(parsed.length).find(({fields}) => fields.length > 0);
    if (error instanceof TypeError && missing) {
      throw new Error(
        `${describe}: it needs a config object, for example {${missing.fields.map(field => `"${field}":…`).join(', ')}}.`
      );
    }
    throw new Error(`${describe}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!Number.isInteger(required) || required < 1) {
    throw new Error(
      `${describe}: they leave it needing "${required}" inputs. Check the arguments this indicator expects, such as an interval ("sma 20") or a config ("psar {\\"accelerationStep\\":0.02}").`
    );
  }
  return {create, name: exportedName};
}
