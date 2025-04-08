export const JSON_EXAMPLES = {
  basic: `{
  "name": "JSON格式化工具",
  "features": ["美化", "压缩", "折叠", "行号显示"],
  "examples": {
    "boolean": true,
    "number": 42,
    "string": "Hello World",
    "null": null,
    "array": [1, 2, 3],
    "nested": {
      "a": "值1",
      "b": "值2"
    }
  }
}`,
  complex: `{
  "glossary": {
    "title": "示例词汇表",
    "GlossDiv": {
      "title": "S",
      "GlossList": {
        "GlossEntry": {
          "ID": "SGML",
          "SortAs": "SGML",
          "GlossTerm": "标准通用标记语言",
          "Acronym": "SGML",
          "Abbrev": "ISO 8879:1986",
          "GlossDef": {
            "para": "一种用于创建标记语言的元语言，比如HTML。",
            "GlossSeeAlso": ["GML", "XML"]
          },
          "GlossSee": "markup"
        }
      }
    }
  }
}`,
  array: `[
  {
    "id": 1,
    "name": "张三",
    "age": 28,
    "email": "zhangsan@example.com",
    "active": true,
    "roles": ["admin", "user"],
    "address": {
      "city": "北京",
      "street": "朝阳区",
      "postcode": "100000"
    }
  },
  {
    "id": 2,
    "name": "李四",
    "age": 32,
    "email": "lisi@example.com",
    "active": false,
    "roles": ["user"],
    "address": {
      "city": "上海",
      "street": "浦东新区",
      "postcode": "200000"
    }
  }
]`
};