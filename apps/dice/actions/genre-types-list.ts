import { stringFilter } from "../lib/filters.ts";
import { listAction } from "../lib/rows.ts";

export default listAction({
  key: "genre-types-list",
  title: "List genre types",
  resource: "genreTypes",
  nodeType: "GenreType",
  whereType: "GenreTypeWhereInput",
  fields: "id name",
  fieldsExample: "genres(first: 50) { edges { node { id name } } }",
  filters: [stringFilter("name", "name", "Name")],
});
