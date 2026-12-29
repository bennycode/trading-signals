import {assertKeysAreRead, type configPositions} from './constructorProbe.js';

type ConfigPositions = ReturnType<typeof configPositions>;

/** An indicator instance passes as an argument (MACD takes three); a bare config object does not. */
function isIndicatorInstance(value: object): boolean {
  return typeof Reflect.get(value, 'update') === 'function';
}

function assertSettingsAreRead(exportedName: string, argument: object, {fields, nested}: ConfigPositions[number]) {
  assertKeysAreRead(exportedName, argument, fields);
  for (const [key, nestedFields] of nested) {
    if (nestedFields.length === 0 || !(key in argument)) {
      continue;
    }
    const value: unknown = Reflect.get(argument, key);
    // A setting of its own that is handed a number is boxed and ignored, exactly like a whole config would be.
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(
        `${exportedName}'s "${key}" takes its settings in a config object, so "${JSON.stringify(value)}" would leave those defaults in place. It expects ${nestedFields.map(field => `"${field}"`).join(', ')}.`
      );
    }
    assertKeysAreRead(`${exportedName}'s "${key}"`, value, nestedFields);
  }
}

type ArgumentCheck = {
  args: readonly string[];
  exportedName: string;
  parsed: readonly unknown[];
  positions: ConfigPositions;
};

/** An argument the constructor drops leaves a default in place, which the caller would never notice. */
export function assertArgumentsAreRead({args, exportedName, parsed, positions}: ArgumentCheck) {
  for (const [index, argument] of parsed.entries()) {
    const position = positions[index];
    if (!position) {
      continue;
    }
    const {fields} = position;
    // An array is an object to `typeof`, but it carries no settings either.
    const isBareObject =
      typeof argument === 'object' && argument !== null && !Array.isArray(argument) && !isIndicatorInstance(argument);
    const expectation =
      args.length === 1
        ? `${exportedName} takes its settings in a config object`
        : `${exportedName} expects a config object in position ${index + 1}`;
    if (fields.length > 0 && !isBareObject) {
      throw new Error(
        `${expectation}, so "${args[index]}" would leave those defaults in place. Pass JSON instead, for example {${fields.map(field => `"${field}":…`).join(', ')}}.`
      );
    }
    /*
     * A number consumed by assignment leaves no trace, so an unread position is only suspicious for
     * a value that could not be one: a bare object. Excess arguments are caught by their count.
     */
    if (fields.length === 0 && isBareObject) {
      throw new Error(
        `${exportedName} never reads the argument in position ${index + 1}, so "${args[index]}" is lost.`
      );
    }
    /*
     * The keys are checked against the ones the constructor reached for, because a misspelled
     * setting is dropped by the destructuring and leaves its default in place: an indicator asked
     * for "intervall" would report a reading for the interval it was never given.
     */
    if (fields.length > 0 && argument !== null && typeof argument === 'object') {
      assertSettingsAreRead(exportedName, argument, position);
    }
  }
}
