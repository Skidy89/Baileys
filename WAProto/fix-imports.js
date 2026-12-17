import { readFileSync, writeFileSync } from 'fs';
import { exit } from 'process';

const filePath = './index.js'

try {
  let content = readFileSync(filePath, 'utf8')

  content = content.replace(/import \* as (\$protobuf) from/g, 'import $1 from')
  content = content.replace(/(['"])protobufjs\/minimal(['"])/g, '$1protobufjs/minimal.js$2')

  const marker = 'const $root = $protobuf.roots["default"] || ($protobuf.roots["default"] = {});\n\n'
  const longToStringHelper =
    'function longToString(value, unsigned) {\n' +
    '\tif (typeof value === "string") {\n' +
    '\t\treturn value;\n' +
    '\t}\n' +
    '\tif (typeof value === "number") {\n' +
    '\t\treturn String(value);\n' +
    '\t}\n' +
    '\t// Fast path: convert Long {low, high} directly via native BigInt\n' +
    '\t// BigInt.toString() is a native C++ operation, much faster than Long\'s pure JS division loops\n' +
    '\tif (value && typeof value.low === "number" && typeof value.high === "number") {\n' +
    '\t\tconst lo = BigInt(value.low >>> 0);\n' +
    '\t\tconst hi = BigInt(value.high >>> 0);\n' +
    '\t\tconst combined = (hi << 32n) | lo;\n' +
    '\t\tif (!unsigned && value.high < 0) {\n' +
    '\t\t\treturn (combined - (1n << 64n)).toString();\n' +
    '\t\t}\n' +
    '\t\treturn combined.toString();\n' +
    '\t}\n' +
    '\treturn String(value);\n' +
    '}\n\n'
  const longToNumberHelper =
    'function longToNumber(value, unsigned) {\n' +
    '\tif (typeof value === "number") {\n' +
    '\t\treturn value;\n' +
    '\t}\n' +
    '\tif (typeof value === "string") {\n' +
    '\t\treturn Number(value);\n' +
    '\t}\n' +
    '\t// Fast path: convert Long {low, high} directly via native BigInt\n' +
    '\tif (value && typeof value.low === "number" && typeof value.high === "number") {\n' +
    '\t\tconst lo = BigInt(value.low >>> 0);\n' +
    '\t\tconst hi = BigInt(value.high >>> 0);\n' +
    '\t\tconst combined = (hi << 32n) | lo;\n' +
    '\t\tif (!unsigned && value.high < 0) {\n' +
    '\t\t\treturn Number(combined - (1n << 64n));\n' +
    '\t\t}\n' +
    '\t\treturn Number(combined);\n' +
    '\t}\n' +
    '\treturn Number(value);\n' +
    '}\n\n'

  if (!content.includes('function longToString(')) {
    const markerIndex = content.indexOf(marker)
    if (markerIndex === -1) {
      throw new Error('Unable to inject Long helpers: marker not found in WAProto index output')
    }

    content = content.replace(marker, `${marker}${longToStringHelper}${longToNumberHelper}`)
  } else {
    const longToStringRegex = /function longToString\(value, unsigned\) {\n[\s\S]*?\n}\n\n/
    const longToNumberRegex = /function longToNumber\(value, unsigned\) {\n[\s\S]*?\n}\n\n/

    if (!longToStringRegex.test(content) || !longToNumberRegex.test(content)) {
      throw new Error('Unable to update Long helpers: existing definitions not found')
    }

    content = content.replace(longToStringRegex, longToStringHelper)
    content = content.replace(longToNumberRegex, longToNumberHelper)
  }

  const longPattern = /([ \t]+d\.(\w+) = )o\.longs === String \? \$util\.Long\.prototype\.toString\.call\(m\.\2\) : o\.longs === Number \? new \$util\.LongBits\(m\.\2\.low >>> 0, m\.\2\.high >>> 0\)\.toNumber\((true)?\) : m\.\2;/g
  content = content.replace(longPattern, (_match, prefix, field, unsignedFlag) => {
    const unsignedArg = unsignedFlag ? ', true' : ''
    return `${prefix}o.longs === String ? longToString(m.${field}${unsignedArg}) : o.longs === Number ? longToNumber(m.${field}${unsignedArg}) : m.${field};`
  })

  // Define each top-level type on first use instead of at import: a bot touches a small part of
  // the schema, and building all of it costs memory and startup (most under bun compile)
  const lazyTypeHelper =
    'function lazyType(namespace, name, define) {\n' +
    '    Object.defineProperty(namespace, name, {\n' +
    '        configurable: true,\n' +
    '        enumerable: true,\n' +
    '        get() {\n' +
    '            const value = define();\n' +
    '            Object.defineProperty(namespace, name, { value, writable: true, enumerable: true, configurable: true });\n' +
    '            return value;\n' +
    '        },\n' +
    '        set(value) {\n' +
    '            Object.defineProperty(namespace, name, { value, writable: true, enumerable: true, configurable: true });\n' +
    '        }\n' +
    '    });\n' +
    '}\n\n'
  const eagerType = /^    proto\.(\w+) = \(function\(\) \{$/gm
  const eagerCount = (content.match(eagerType) || []).length
  if (eagerCount > 0) {
    const eagerClose = /^    \}\)\(\);$/gm
    if ((content.match(eagerClose) || []).length !== eagerCount) {
      throw new Error('Unable to make types lazy: unexpected layout of top-level types')
    }
    content = content.replace(eagerType, '    lazyType(proto, "$1", function() {')
    content = content.replace(eagerClose, '    });')
    if (!content.includes('function lazyType(')) {
      content = content.replace('export const proto = $root.proto', `${lazyTypeHelper}export const proto = $root.proto`)
    }
  }

  writeFileSync(filePath, content, 'utf8')

  const declarationPath = './index.d.ts'
  let declaration = readFileSync(declarationPath, 'utf8')
  declaration = declaration.replace(/import Long = require\((['"])long\1\);/, 'import type Long from "long";')
  if (/\b(module\.exports|exports\.|require\s*\()/.test(content)) {
    throw new Error('Generated protobuf JavaScript still contains CommonJS output')
  }
  if (/import\s+\w+\s*=\s*require\s*\(/.test(declaration)) {
    throw new Error('Generated protobuf declarations still contain CommonJS imports')
  }
  writeFileSync(declarationPath, declaration, 'utf8')

  console.log(`✅ Fixed imports in ${filePath}`)
} catch (error) {
  console.error(`❌ Error fixing imports: ${error.message}`)
  exit(1)
}
