package heidi

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math/big"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/openapi"
	"helvetly.com/api/internal/store"
)

// query_records reads every record of one kind through its guarded list operation, page by page, and filters, sorts,
// groups and sums them here: the model states the question, the server does the counting over the whole workspace.
const queryOp = "query_records"

var querySources = map[string]string{
	"invoices": "list_invoices", "quotes": "list_quotes", "clients": "list_clients", "expenses": "list_expenses",
	"products": "list_products", "documents": "list_documents", "engagements": "list_engagements",
}

const (
	queryPageSize = 200
	queryMaxPages = 250 // 50 000 records of one kind
	queryMaxRows  = 200 // rows returned to the model; counts and totals always cover every match
)

var queryBody = json.RawMessage(`{"type":"object","required":["source"],"properties":{
"source":{"type":"string","enum":["invoices","quotes","clients","expenses","products","documents","engagements"]},
"where":{"type":"array","description":"All conditions must hold. Fields are the record's field names; nested ones joined with a dot, such as client.name.","items":{"type":"object","required":["field","op"],"properties":{
"field":{"type":"string"},
"op":{"type":"string","enum":["eq","ne","lt","le","gt","ge","prefix","contains","in","empty","not_empty"],"description":"prefix and contains ignore case; lt/le/gt/ge compare numbers numerically and dates (YYYY-MM-DD) in order; in takes a comma-separated list."},
"value":{"type":"string"}}}},
"sort":{"type":"string","description":"Field to sort by."},
"desc":{"type":"boolean"},
"limit":{"type":"integer","description":"Rows to return, at most 200; matched counts every record."},
"group_by":{"type":"string","description":"Field to group by, such as currency, status or client.name; a date field with :month, :year or :weekday groups by that part, such as issue_date:month."},
"aggregate":{"type":"string","enum":["count","sum","avg","min","max"]},
"of":{"type":"string","description":"Numeric field to aggregate, such as total or amount_due."}}}`)

var queryOperation = openapi.Operation{
	ID: queryOp, Method: http.MethodGet, Tag: "Reports", JSONOnly: true, Body: queryBody, BodyRequired: true,
	Summary: "Search, filter, count, sort and total any records across the whole workspace",
	Description: "Reads every record of the source, not one page. Use it for questions with conditions or calculations: numbers or names starting with or containing something, ranges of numbers, amounts or dates, top or bottom N, counts, sums and averages per client, currency, status or month, records without something. " +
		"Call it once per source; for invoices and quotes together call it for each. Field * with contains matches a word in any field (a supplier, description, file or client name). " +
		"Never add amounts of different currencies: total or average per currency (group_by currency). Countries are ISO codes (PL, CH, DE). " +
		"When nothing matched, values_present shows what the filtered fields hold; query again with those values. " +
		"Invoices and quotes mean issued ones (status ne draft) unless the user asks about drafts or all of them; unpaid or due means status in open,overdue; a quote turned into an invoice has invoice.number (empty when it never was); paid in a period goes by paid_on, the latest payment's date; first, last, newest and oldest go by issue_date (expenses by document_date). " +
		"Agreements, contracts and other files are documents (name, kind, tags). Names may be written in another language than the user's (warsztat strategii marki is Brand strategy workshop): when a name matches nothing, read the source without that condition and choose by meaning. " +
		"To combine sources (invoices of clients in a country), query the clients first, then the invoices with client.name in those names. Fields per source:" + queryFieldGuide(),
}

// sourceFields names each source's fields from its list response schema, so the model asks for fields that exist.
var sourceFields = func() map[string][]string {
	out := map[string][]string{}
	byID := map[string]openapi.Operation{}
	for _, op := range openapi.Operations {
		byID[op.ID] = op
	}
	var walk func(prefix string, schema map[string]any, depth int, into *[]string)
	walk = func(prefix string, schema map[string]any, depth int, into *[]string) {
		props, _ := schema["properties"].(map[string]any)
		for _, name := range slices.Sorted(maps.Keys(props)) {
			if !allowedFact[name] {
				continue
			}
			key := name
			if prefix != "" {
				key = prefix + "." + name
			}
			child, _ := props[name].(map[string]any)
			// A nullable or composed object (anyOf, oneOf, allOf, type ["object","null"]) is still an object.
			for _, key := range []string{"anyOf", "oneOf", "allOf"} {
				options, _ := child[key].([]any)
				for _, o := range options {
					if m, _ := o.(map[string]any); m["properties"] != nil {
						child = m
					}
				}
			}
			kind := child["type"]
			if child["properties"] != nil {
				kind = "object"
			}
			switch kind {
			case "object":
				if depth < 2 {
					walk(key, child, depth+1, into)
				}
			case "array":
				if items, _ := child["items"].(map[string]any); items["type"] == "string" {
					*into = append(*into, key)
				}
			default:
				*into = append(*into, key)
			}
		}
	}
	for source, id := range querySources {
		var schema map[string]any
		if json.Unmarshal(byID[id].Response, &schema) != nil {
			continue
		}
		data, _ := schema["properties"].(map[string]any)["data"].(map[string]any)
		items, _ := data["items"].(map[string]any)
		var fields []string
		walk("", items, 0, &fields)
		out[source] = fields
	}
	return out
}()

func queryFieldGuide() string {
	var b strings.Builder
	for _, source := range slices.Sorted(maps.Keys(sourceFields)) {
		b.WriteString(" " + source + ": " + strings.Join(sourceFields[source], ", ") + ".")
	}
	return b.String()
}

type queryCondition struct{ Field, Op, Value string }
type recordQuery struct {
	Source    string           `json:"source"`
	Where     []queryCondition `json:"where"`
	Sort      string           `json:"sort"`
	Desc      bool             `json:"desc"`
	Limit     int              `json:"limit"`
	GroupBy   string           `json:"group_by"`
	Aggregate string           `json:"aggregate"`
	Of        string           `json:"of"`
}

// queryAllowed is whether the session may read at least one source.
func queryAllowed(sess store.Session) bool {
	for _, id := range querySources {
		if canOperate(sess, workspaceOps[id]) {
			return true
		}
	}
	return false
}

func (s *Service) queryRecords(r *http.Request, sess store.Session, body json.RawMessage) (json.RawMessage, error) {
	var q recordQuery
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&q); err != nil {
		return nil, invalid("query_records: " + err.Error())
	}
	list, ok := querySources[q.Source]
	if !ok {
		return nil, invalid("query_records: source must be one of invoices, quotes, clients, expenses, products, documents, engagements")
	}
	if !canOperate(sess, workspaceOps[list]) {
		return nil, auth.Error(403, "forbidden", "This needs permission to read "+q.Source+".", nil)
	}
	rows, err := s.readAll(r, sess, list, nil)
	if err != nil {
		return nil, err
	}
	return runQuery(q, rows)
}

// listAll answers a list read with every record its filters match, not its first page.
func (s *Service) listAll(r *http.Request, sess store.Session, c workspaceCommand) (json.RawMessage, error) {
	rows, err := s.readAll(r, sess, c.Operation, c.Params)
	if err != nil {
		return nil, err
	}
	note := ""
	if search := c.Params["search"]; len(rows) == 0 && search != "" {
		// A search word in another language or spelling finds nothing; a short list read whole lets the model match by meaning.
		plain := maps.Clone(c.Params)
		delete(plain, "search")
		if all, err := s.readAll(r, sess, c.Operation, plain); err == nil && len(all) <= queryMaxRows {
			rows, note = all, "The search "+strconv.Quote(search)+" matched nothing; these are all records without it. Pick the ones it means (another language, spelling or a longer name), or say none fits."
		}
	}
	for source, id := range querySources {
		if id == c.Operation {
			raw, err := runQuery(recordQuery{Source: source, Limit: queryMaxRows}, rows)
			if err != nil || note == "" {
				return raw, err
			}
			var out struct {
				Data    map[string]any `json:"data"`
				Partial bool           `json:"partial"`
			}
			if err := json.Unmarshal(raw, &out); err != nil {
				return nil, err
			}
			out.Data["note"] = note
			return json.Marshal(out)
		}
	}
	return nil, fmt.Errorf("list %s has no source", c.Operation)
}

// readAll pages through a list operation; each row is flattened to the business fields Heidi may see.
func (s *Service) readAll(r *http.Request, sess store.Session, list string, filters map[string]string) ([]map[string]string, error) {
	var rows []map[string]string
	for page := 1; page <= queryMaxPages; page++ {
		params := map[string]string{}
		for k, v := range filters {
			if k != "page" && k != "page_size" && k != "limit" {
				params[k] = v
			}
		}
		params["page"], params["page_size"] = strconv.Itoa(page), strconv.Itoa(queryPageSize)
		raw, err := s.execute(r, sess, workspaceCommand{Operation: list, all: true, Params: params})
		if err != nil {
			return nil, err
		}
		var res struct {
			Data []map[string]any
			Meta struct {
				TotalPages int  `json:"total_pages"`
				HasMore    bool `json:"has_more"`
			}
		}
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.UseNumber()
		if err := dec.Decode(&res); err != nil {
			return nil, fmt.Errorf("query %s: %w", list, err)
		}
		for _, item := range res.Data {
			row := map[string]string{}
			flatten("", item, row)
			rows = append(rows, row)
		}
		if len(res.Data) < queryPageSize || (!res.Meta.HasMore && res.Meta.TotalPages <= page) {
			break
		}
	}
	return rows, nil
}

var allowedFact = func() map[string]bool {
	m := map[string]bool{}
	for _, f := range factFields {
		m[f] = true
	}
	return m
}()

func flatten(prefix string, v any, row map[string]string) {
	switch x := v.(type) {
	case map[string]any:
		for k, val := range x {
			if allowedFact[k] {
				key := k
				if prefix != "" {
					key = prefix + "." + k
				}
				flatten(key, val, row)
			}
		}
	case []any:
		var parts []string
		for _, item := range x {
			if s, ok := item.(string); ok {
				parts = append(parts, s)
			}
		}
		if len(parts) > 0 {
			row[prefix] = strings.Join(parts, ", ")
		}
	case nil:
	case string:
		if len([]rune(x)) > 200 {
			x = string([]rune(x)[:200]) + "…"
		}
		row[prefix] = x
	default:
		row[prefix] = fmt.Sprint(x)
	}
}

func number(s string) (*big.Rat, bool) {
	if s == "" {
		return nil, false
	}
	return new(big.Rat).SetString(s)
}

func compare(a, b string) int {
	if x, ok := number(a); ok {
		if y, ok := number(b); ok {
			return x.Cmp(y)
		}
	}
	return strings.Compare(strings.ToLower(a), strings.ToLower(b))
}

func (c queryCondition) holds(row map[string]string) (bool, error) {
	if c.Field == "*" {
		// Any field: a word that may be a name, supplier, description or file name.
		for _, v := range row {
			if strings.Contains(strings.ToLower(v), strings.ToLower(c.Value)) {
				return c.Op != "ne", nil
			}
		}
		return c.Op == "ne", nil
	}
	v, present := row[c.Field]
	low, want := strings.ToLower(v), strings.ToLower(c.Value)
	switch c.Op {
	case "eq":
		return compare(v, c.Value) == 0, nil
	case "ne":
		return compare(v, c.Value) != 0, nil
	case "lt":
		return present && compare(v, c.Value) < 0, nil
	case "le":
		return present && compare(v, c.Value) <= 0, nil
	case "gt":
		return present && compare(v, c.Value) > 0, nil
	case "ge":
		return present && compare(v, c.Value) >= 0, nil
	case "prefix":
		return strings.HasPrefix(low, want), nil
	case "contains":
		return strings.Contains(low, want), nil
	case "in":
		for _, option := range strings.Split(c.Value, ",") {
			if compare(v, strings.TrimSpace(option)) == 0 {
				return true, nil
			}
		}
		return false, nil
	case "empty":
		return v == "", nil
	case "not_empty":
		return v != "", nil
	}
	return false, errors.New("unknown op " + c.Op)
}

func runQuery(q recordQuery, rows []map[string]string) (json.RawMessage, error) {
	// A field the schema names counts as known even when no row has it yet (no quote was invoiced: invoice.number).
	fields := map[string]bool{}
	for _, f := range sourceFields[q.Source] {
		fields[f] = true
	}
	for _, row := range rows {
		for k := range row {
			fields[k] = true
		}
	}
	known := slices.Sorted(func(yield func(string) bool) {
		for k := range fields {
			if !yield(k) {
				return
			}
		}
	})
	unknown := func(f string) error {
		if f == "" || f == "*" || fields[f] || len(rows) == 0 {
			return nil
		}
		return invalid(fmt.Sprintf("query_records: %s has no field %q; fields: %s", q.Source, f, strings.Join(known, ", ")))
	}
	groupField, _, _ := strings.Cut(q.GroupBy, ":")
	for _, f := range append([]string{q.Sort, groupField, q.Of}, func() (fs []string) {
		for _, c := range q.Where {
			fs = append(fs, c.Field)
		}
		return
	}()...) {
		if err := unknown(f); err != nil {
			return nil, err
		}
	}
	var matched []map[string]string
	for _, row := range rows {
		keep := true
		for _, c := range q.Where {
			ok, err := c.holds(row)
			if err != nil {
				return nil, invalid("query_records: " + err.Error())
			}
			if !ok {
				keep = false
				break
			}
		}
		if keep {
			matched = append(matched, row)
		}
	}
	if q.Sort != "" {
		sort.SliceStable(matched, func(i, j int) bool {
			c := compare(matched[i][q.Sort], matched[j][q.Sort])
			if q.Desc {
				return c > 0
			}
			return c < 0
		})
	}
	result := map[string]any{"source": q.Source, "scanned": len(rows), "matched": len(matched), "fields": known}
	if len(matched) == 0 && len(q.Where) > 0 {
		// Nothing matched: show what the filtered fields hold (PL, not Poland; the exact product name), to try again.
		values := map[string][]string{}
		for _, c := range q.Where {
			if c.Field == "*" || values[c.Field] != nil {
				continue
			}
			seen := map[string]bool{}
			for _, row := range rows {
				if v := row[c.Field]; v != "" && len(v) <= 80 && !seen[v] && len(seen) < 40 {
					seen[v] = true
				}
			}
			values[c.Field] = slices.Sorted(maps.Keys(seen))
		}
		result["values_present"] = values
		// A name in another language or spelling matches nothing: offer the records the other conditions allow.
		var loose []map[string]string
		for _, row := range rows {
			keep := true
			for _, c := range q.Where {
				if _, numeric := number(c.Value); (c.Op == "contains" || c.Op == "prefix" || c.Op == "eq") && !numeric {
					continue
				}
				if ok, _ := c.holds(row); !ok {
					keep = false
					break
				}
			}
			if keep {
				loose = append(loose, row)
			}
		}
		if len(loose) > 0 && len(loose) <= queryMaxRows {
			result["candidates"] = loose
			result["note"] = "No record matched the text conditions as written. candidates are the records without them: pick the ones the user means (another language, spelling or a longer name), or say none fits."
		}
	}
	if q.Aggregate != "" || q.GroupBy != "" {
		agg := q.Aggregate
		if agg == "" {
			agg = "count"
		}
		if agg != "count" && q.Of == "" {
			return nil, invalid("query_records: aggregate " + agg + " needs of, a numeric field")
		}
		groups := map[string][]map[string]string{}
		var order []string
		for _, row := range matched {
			key := ""
			if q.GroupBy != "" {
				key = groupKey(row, q.GroupBy)
			}
			if _, seen := groups[key]; !seen {
				order = append(order, key)
			}
			groups[key] = append(groups[key], row)
		}
		var out []map[string]any
		for _, key := range order {
			g := map[string]any{"count": len(groups[key])}
			if q.GroupBy != "" {
				g[q.GroupBy] = key
			}
			if agg != "count" {
				g[agg+"_"+q.Of] = aggregate(agg, q.Of, groups[key])
			}
			out = append(out, g)
		}
		result["groups"] = out
	}
	limit := q.Limit
	if limit <= 0 || limit > queryMaxRows {
		limit = min(queryMaxRows, 50)
		if q.Limit > queryMaxRows {
			limit = queryMaxRows
		}
	}
	if q.GroupBy == "" || q.Limit > 0 {
		result["rows"] = matched[:min(limit, len(matched))]
		result["rows_complete"] = len(matched) <= limit
	}
	raw, err := json.Marshal(map[string]any{"data": result, "partial": false})
	for err == nil && len(raw) > 96<<10 && limit > 5 {
		// Keep counts and totals; return fewer example rows.
		limit /= 2
		result["rows"] = matched[:min(limit, len(matched))]
		result["rows_complete"] = len(matched) <= limit
		raw, err = json.Marshal(map[string]any{"data": result, "partial": false})
	}
	return raw, err
}

// groupKey is a row's group: a field's value, or a part of a date field (issue_date:month is 2026-11).
func groupKey(row map[string]string, by string) string {
	field, part, _ := strings.Cut(by, ":")
	v := row[field]
	day, err := time.Parse(time.DateOnly, v[:min(10, len(v))])
	if part == "" || err != nil {
		return v
	}
	switch part {
	case "year":
		return day.Format("2006")
	case "weekday":
		return day.Format("Monday")
	}
	return day.Format("2006-01")
}

func aggregate(kind, field string, rows []map[string]string) string {
	var acc *big.Rat
	n := 0
	for _, row := range rows {
		v, ok := number(row[field])
		if !ok {
			continue
		}
		n++
		switch {
		case acc == nil:
			acc = new(big.Rat).Set(v)
		case kind == "sum" || kind == "avg":
			acc.Add(acc, v)
		case kind == "min" && v.Cmp(acc) < 0, kind == "max" && v.Cmp(acc) > 0:
			acc.Set(v)
		}
	}
	if acc == nil {
		return ""
	}
	if kind == "avg" {
		acc.Quo(acc, new(big.Rat).SetInt64(int64(n)))
	}
	return acc.FloatString(2)
}
