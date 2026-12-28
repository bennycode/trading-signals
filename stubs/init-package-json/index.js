export default function initPackageJson() {
  throw new Error(
    '"lerna create" is disabled because it depends on a vulnerable package. See stubs/init-package-json/package.json.'
  );
}
