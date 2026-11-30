package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type tableSpec struct {
	Name          string
	OwnerCol      string
	PKCols        []string
	AllowedCols   map[string]string // col -> pg type ("uuid", "text", "timestamptz", "int", "bigint", "bool", "jsonb")
	DefaultCols   []string
	RequiresGates bool
	PublicInsert  bool
}

var tables = map[string]tableSpec{
	"notes": {
		Name:     "notes",
		OwnerCol: "user_pubkey",
		PKCols:   []string{"id"},
		AllowedCols: map[string]string{
			"id":             "uuid",
			"user_pubkey":    "text",
			"ciphertext":     "text",
			"nonce":          "text",
			"created_at":     "timestamptz",
			"updated_at":     "timestamptz",
			"changed_at":     "timestamptz",
			"deleted_at":     "timestamptz",
			"key_epoch":      "int",
			"client_bind":    "int",
			"tombstone_seal": "text",
			"metadata":       "jsonb",
		},
		DefaultCols:   []string{"id", "user_pubkey", "ciphertext", "nonce", "created_at", "updated_at", "changed_at", "deleted_at", "key_epoch", "client_bind", "tombstone_seal", "metadata"},
		RequiresGates: true,
	},
	"note_versions": {
		Name:     "note_versions",
		OwnerCol: "user_pubkey",
		PKCols:   []string{"id"},
		AllowedCols: map[string]string{
			"id":          "uuid",
			"note_id":     "uuid",
			"user_pubkey": "text",
			"ciphertext":  "text",
			"nonce":       "text",
			"key_epoch":   "int",
			"created_at":  "timestamptz",
		},
		DefaultCols:   []string{"id", "note_id", "user_pubkey", "ciphertext", "nonce", "key_epoch", "created_at"},
		RequiresGates: true,
	},
	"user_settings": {
		Name:     "user_settings",
		OwnerCol: "user_pubkey",
		PKCols:   []string{"user_pubkey"},
		AllowedCols: map[string]string{
			"user_pubkey": "text",
			"ciphertext":  "text",
			"nonce":       "text",
			"key_epoch":   "int",
			"updated_at":  "timestamptz",
			"metadata":    "jsonb",
		},
		DefaultCols:   []string{"user_pubkey", "ciphertext", "nonce", "key_epoch", "updated_at", "metadata"},
		RequiresGates: true,
	},
	"devices": {
		Name:     "devices",
		OwnerCol: "pubkey",
		PKCols:   []string{"pubkey", "device_id"},
		AllowedCols: map[string]string{
			"pubkey":        "text",
			"device_id":     "text",
			"device_name":   "text",
			"platform":      "text",
			"app_version":   "text",
			"device_group":  "text",
			"platform_hash": "text",
			"gpu_hash":      "text",
			"cores_hash":    "text",
			"language_hash": "text",
			"metadata":      "jsonb",
			"created_at":    "timestamptz",
			"last_seen_at":  "timestamptz",
			"revoked_at":    "timestamptz",
		},
		DefaultCols: []string{"pubkey", "device_id", "device_name", "platform", "app_version", "device_group", "created_at", "last_seen_at", "revoked_at"},
	},
	"pubkey_quotas": {
		Name:     "pubkey_quotas",
		OwnerCol: "user_pubkey",
		PKCols:   []string{"user_pubkey"},
		AllowedCols: map[string]string{
			"user_pubkey":          "text",
			"note_count":           "int",
			"total_bytes":          "bigint",
			"image_bytes":          "bigint",
			"quota_exceeded_since": "timestamptz",
			"updated_at":           "timestamptz",
		},
		DefaultCols: []string{"user_pubkey", "note_count", "total_bytes", "image_bytes", "quota_exceeded_since", "updated_at"},
	},
	"pending_blob_gc": {
		Name:     "pending_blob_gc",
		OwnerCol: "user_pubkey",
		PKCols:   []string{"user_pubkey", "uuid"},
		AllowedCols: map[string]string{
			"user_pubkey": "text",
			"uuid":        "uuid",
			"created_at":  "timestamptz",
		},
		DefaultCols: []string{"user_pubkey", "uuid", "created_at"},
	},
	"pro_pubkeys": {
		Name:     "pro_pubkeys",
		OwnerCol: "pubkey",
		PKCols:   []string{"pubkey"},
		AllowedCols: map[string]string{
			"pubkey":       "text",
			"amount_cents": "int",
			"created_at":   "timestamptz",
		},
		DefaultCols: []string{"pubkey", "amount_cents", "created_at"},
	},
	"extension_tokens": {
		Name:     "extension_tokens",
		OwnerCol: "user_pubkey",
		PKCols:   []string{"id"},
		AllowedCols: map[string]string{
			"id":           "uuid",
			"user_pubkey":  "text",
			"client":       "text",
			"label":        "text",
			"version":      "text",
			"clips":        "bool",
			"logins":       "bool",
			"key_tag":      "text",
			"created_at":   "timestamptz",
			"last_used_at": "timestamptz",
			"last_clip_at": "timestamptz",
		},
		DefaultCols: []string{"id", "user_pubkey", "client", "label", "version", "clips", "logins", "key_tag", "created_at", "last_used_at", "last_clip_at"},
	},
	"extension_accounts": {
		Name:     "extension_accounts",
		OwnerCol: "user_pubkey",
		PKCols:   []string{"user_pubkey"},
		AllowedCols: map[string]string{
			"user_pubkey": "text",
			"key_tag":     "text",
			"ksrv_map":    "jsonb",
			"updated_at":  "timestamptz",
		},
		DefaultCols: []string{"user_pubkey", "key_tag", "ksrv_map", "updated_at"},
	},
	"extension_inbox": {
		Name:     "extension_inbox",
		OwnerCol: "user_pubkey",
		PKCols:   []string{"id"},
		AllowedCols: map[string]string{
			"id":          "uuid",
			"user_pubkey": "text",
			"kind":        "text",
			"payload":     "text",
			"client":      "text",
			"token_id":    "uuid",
			"claimed_by":  "text",
			"claimed_at":  "timestamptz",
			"created_at":  "timestamptz",
		},
		DefaultCols: []string{"id", "user_pubkey", "kind", "payload", "client", "token_id", "created_at"},
	},
	"extension_logins": {
		Name:     "extension_logins",
		OwnerCol: "user_pubkey",
		PKCols:   []string{"id"},
		AllowedCols: map[string]string{
			"id":          "uuid",
			"user_pubkey": "text",
			"key_tag":     "text",
			"ciphertext":  "text",
			"nonce":       "text",
			"deleted":     "bool",
			"updated_at":  "timestamptz",
		},
		DefaultCols: []string{"id", "user_pubkey", "key_tag", "ciphertext", "nonce", "deleted", "updated_at"},
	},
	"admin_events": {
		Name:     "admin_events",
		OwnerCol: "",
		PKCols:   []string{"id"},
		AllowedCols: map[string]string{
			"id":         "bigint",
			"type":       "text",
			"source":     "text",
			"created_at": "timestamptz",
		},
		DefaultCols:  []string{"id", "type", "source", "created_at"},
		PublicInsert: true,
	},
}

var validIdentRe = regexp.MustCompile(`^[a-z_][a-z0-9_]*$`)

func (s *Server) lookupTableAndAuth(w http.ResponseWriter, r *http.Request, writeMethod bool) (tableSpec, AuthInfo, bool) {
	tableName := chi.URLParam(r, "table")
	spec, ok := tables[tableName]
	if !ok {
		writePgrstError(w, http.StatusNotFound, "PGRST205", "Could not find the table '"+tableName+"' in the schema cache")
		return tableSpec{}, AuthInfo{}, false
	}
	auth := authFrom(r)
	if spec.PublicInsert && writeMethod && r.Method == http.MethodPost {
		return spec, auth, true
	}
	if !auth.Authenticated() {
		writePgrstError(w, http.StatusUnauthorized, "PGRST301", "JWT required")
		return tableSpec{}, AuthInfo{}, false
	}
	if auth.Pubkey == "" {
		writePgrstError(w, http.StatusForbidden, "42501", "pubkey_not_linked")
		return tableSpec{}, AuthInfo{}, false
	}
	if spec.RequiresGates {
		if err := s.checkAccountGates(r.Context(), w, auth, true); err != nil {
			return tableSpec{}, AuthInfo{}, false
		}
	}
	return spec, auth, true
}

func parseSelectCols(spec tableSpec, raw string) ([]string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "*" {
		return spec.DefaultCols, nil
	}
	parts := strings.Split(raw, ",")
	cols := make([]string, 0, len(parts))
	seen := map[string]bool{}
	for _, p := range parts {
		c := strings.TrimSpace(p)
		if c == "" {
			continue
		}
		// Strip PostgREST alias or cast if any (e.g. col:alias)
		if idx := strings.IndexByte(c, ':'); idx >= 0 {
			c = strings.TrimSpace(c[idx+1:])
		}
		if _, ok := spec.AllowedCols[c]; !ok {
			return nil, fmt.Errorf("column %q not found", c)
		}
		if !seen[c] {
			seen[c] = true
			cols = append(cols, c)
		}
	}
	if len(cols) == 0 {
		return spec.DefaultCols, nil
	}
	return cols, nil
}

type sqlBuilder struct {
	args []any
}

func (b *sqlBuilder) addArg(v any) string {
	b.args = append(b.args, v)
	return fmt.Sprintf("$%d", len(b.args))
}

func (b *sqlBuilder) castVal(spec tableSpec, col, raw string) (any, string, error) {
	t, ok := spec.AllowedCols[col]
	if !ok {
		return nil, "", fmt.Errorf("invalid column %s", col)
	}
	switch t {
	case "uuid":
		if _, err := uuid.Parse(raw); err != nil {
			return nil, "", fmt.Errorf("invalid uuid for %s", col)
		}
		return raw, "::uuid", nil
	case "int":
		v, err := strconv.Atoi(raw)
		if err != nil {
			return nil, "", fmt.Errorf("invalid int for %s", col)
		}
		return v, "::int", nil
	case "bigint":
		v, err := strconv.ParseInt(raw, 10, 64)
		if err != nil {
			return nil, "", fmt.Errorf("invalid bigint for %s", col)
		}
		return v, "::bigint", nil
	case "bool":
		v, err := strconv.ParseBool(raw)
		if err != nil {
			return nil, "", fmt.Errorf("invalid bool for %s", col)
		}
		return v, "::bool", nil
	case "timestamptz":
		return raw, "::timestamptz", nil
	default:
		return raw, "::text", nil
	}
}

func (b *sqlBuilder) buildCondition(spec tableSpec, col, expr string) (string, error) {
	if _, ok := spec.AllowedCols[col]; !ok {
		return "", fmt.Errorf("invalid filter column %s", col)
	}
	negated := false
	if strings.HasPrefix(expr, "not.") {
		negated = true
		expr = strings.TrimPrefix(expr, "not.")
	}
	dot := strings.IndexByte(expr, '.')
	if dot <= 0 {
		return "", fmt.Errorf("invalid filter expression %q", expr)
	}
	op := expr[:dot]
	val := expr[dot+1:]

	var cond string
	switch op {
	case "eq":
		v, cast, err := b.castVal(spec, col, val)
		if err != nil {
			return "", err
		}
		cond = fmt.Sprintf("%s = %s%s", col, b.addArg(v), cast)
	case "neq":
		v, cast, err := b.castVal(spec, col, val)
		if err != nil {
			return "", err
		}
		cond = fmt.Sprintf("%s <> %s%s", col, b.addArg(v), cast)
	case "gt":
		v, cast, err := b.castVal(spec, col, val)
		if err != nil {
			return "", err
		}
		cond = fmt.Sprintf("%s > %s%s", col, b.addArg(v), cast)
	case "gte":
		v, cast, err := b.castVal(spec, col, val)
		if err != nil {
			return "", err
		}
		cond = fmt.Sprintf("%s >= %s%s", col, b.addArg(v), cast)
	case "lt":
		v, cast, err := b.castVal(spec, col, val)
		if err != nil {
			return "", err
		}
		cond = fmt.Sprintf("%s < %s%s", col, b.addArg(v), cast)
	case "lte":
		v, cast, err := b.castVal(spec, col, val)
		if err != nil {
			return "", err
		}
		cond = fmt.Sprintf("%s <= %s%s", col, b.addArg(v), cast)
	case "is":
		switch strings.ToLower(val) {
		case "null":
			cond = fmt.Sprintf("%s IS NULL", col)
		case "true":
			cond = fmt.Sprintf("%s IS TRUE", col)
		case "false":
			cond = fmt.Sprintf("%s IS FALSE", col)
		default:
			return "", fmt.Errorf("unsupported is.%s", val)
		}
	case "like", "ilike":
		pattern := strings.ReplaceAll(val, "*", "%")
		kw := "LIKE"
		if op == "ilike" {
			kw = "ILIKE"
		}
		cond = fmt.Sprintf("%s %s %s", col, kw, b.addArg(pattern))
	case "in":
		inner := strings.TrimSpace(val)
		if strings.HasPrefix(inner, "(") && strings.HasSuffix(inner, ")") {
			inner = inner[1 : len(inner)-1]
		}
		items := splitTopLevelCSV(inner)
		if len(items) == 0 {
			cond = "FALSE"
			break
		}
		placeholders := make([]string, 0, len(items))
		for _, item := range items {
			item = strings.Trim(strings.TrimSpace(item), `"`)
			v, cast, err := b.castVal(spec, col, item)
			if err != nil {
				return "", err
			}
			placeholders = append(placeholders, b.addArg(v)+cast)
		}
		cond = fmt.Sprintf("%s IN (%s)", col, strings.Join(placeholders, ", "))
	default:
		return "", fmt.Errorf("unsupported filter op %s", op)
	}
	if negated {
		return "NOT (" + cond + ")", nil
	}
	return cond, nil
}

// splitTopLevelCSV splits comma-separated PostgREST expressions while respecting (...) and "...".
func splitTopLevelCSV(s string) []string {
	var out []string
	depth := 0
	inQuote := false
	start := 0
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c == '"' && (i == 0 || s[i-1] != '\\') {
			inQuote = !inQuote
		} else if !inQuote {
			if c == '(' {
				depth++
			} else if c == ')' && depth > 0 {
				depth--
			} else if c == ',' && depth == 0 {
				out = append(out, s[start:i])
				start = i + 1
			}
		}
	}
	if start < len(s) {
		out = append(out, s[start:])
	}
	return out
}

func (b *sqlBuilder) buildLogicGroup(spec tableSpec, joiner, raw string) (string, error) {
	inner := strings.TrimSpace(raw)
	if strings.HasPrefix(inner, "(") && strings.HasSuffix(inner, ")") {
		inner = inner[1 : len(inner)-1]
	}
	parts := splitTopLevelCSV(inner)
	clauses := make([]string, 0, len(parts))
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if strings.HasPrefix(p, "and(") && strings.HasSuffix(p, ")") {
			sub, err := b.buildLogicGroup(spec, " AND ", strings.TrimPrefix(p, "and"))
			if err != nil {
				return "", err
			}
			if sub != "" {
				clauses = append(clauses, "("+sub+")")
			}
			continue
		}
		if strings.HasPrefix(p, "or(") && strings.HasSuffix(p, ")") {
			sub, err := b.buildLogicGroup(spec, " OR ", strings.TrimPrefix(p, "or"))
			if err != nil {
				return "", err
			}
			if sub != "" {
				clauses = append(clauses, "("+sub+")")
			}
			continue
		}
		dot := strings.IndexByte(p, '.')
		if dot <= 0 {
			return "", fmt.Errorf("invalid logic predicate %q", p)
		}
		col := p[:dot]
		expr := p[dot+1:]
		c, err := b.buildCondition(spec, col, expr)
		if err != nil {
			return "", err
		}
		clauses = append(clauses, c)
	}
	return strings.Join(clauses, joiner), nil
}

func buildWhereFromQuery(spec tableSpec, auth AuthInfo, q url.Values) (string, []any, error) {
	b := &sqlBuilder{}
	clauses := []string{}
	if spec.OwnerCol != "" {
		clauses = append(clauses, fmt.Sprintf("%s = %s", spec.OwnerCol, b.addArg(auth.Pubkey)))
	}
	reserved := map[string]bool{
		"select": true, "order": true, "limit": true, "offset": true, "on_conflict": true, "columns": true,
	}
	for k, vals := range q {
		if reserved[k] {
			continue
		}
		for _, v := range vals {
			if k == "or" {
				c, err := b.buildLogicGroup(spec, " OR ", v)
				if err != nil {
					return "", nil, err
				}
				if c != "" {
					clauses = append(clauses, "("+c+")")
				}
				continue
			}
			if k == "and" {
				c, err := b.buildLogicGroup(spec, " AND ", v)
				if err != nil {
					return "", nil, err
				}
				if c != "" {
					clauses = append(clauses, "("+c+")")
				}
				continue
			}
			c, err := b.buildCondition(spec, k, v)
			if err != nil {
				return "", nil, err
			}
			clauses = append(clauses, c)
		}
	}
	if len(clauses) == 0 {
		return "TRUE", b.args, nil
	}
	return strings.Join(clauses, " AND "), b.args, nil
}

func buildOrderClause(spec tableSpec, raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", nil
	}
	parts := strings.Split(raw, ",")
	items := make([]string, 0, len(parts))
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		segs := strings.Split(p, ".")
		col := segs[0]
		if _, ok := spec.AllowedCols[col]; !ok {
			return "", fmt.Errorf("invalid order column %s", col)
		}
		dir := "ASC"
		nulls := ""
		for _, flag := range segs[1:] {
			switch strings.ToLower(flag) {
			case "asc":
				dir = "ASC"
			case "desc":
				dir = "DESC"
			case "nullsfirst":
				nulls = " NULLS FIRST"
			case "nullslast":
				nulls = " NULLS LAST"
			}
		}
		items = append(items, col+" "+dir+nulls)
	}
	if len(items) == 0 {
		return "", nil
	}
	return " ORDER BY " + strings.Join(items, ", "), nil
}

func scanRowsToMaps(rows pgx.Rows) ([]map[string]any, error) {
	defer rows.Close()
	fds := rows.FieldDescriptions()
	out := []map[string]any{}
	for rows.Next() {
		vals, err := rows.Values()
		if err != nil {
			return nil, err
		}
		m := make(map[string]any, len(fds))
		for i, fd := range fds {
			v := vals[i]
			switch tv := v.(type) {
			case [16]byte:
				u, err := uuid.FromBytes(tv[:])
				if err == nil {
					v = u.String()
				}
			case time.Time:
				v = tv.UTC().Format(time.RFC3339Nano)
			case []byte:
				// jsonb or raw bytes
				var decoded any
				if json.Unmarshal(tv, &decoded) == nil {
					v = decoded
				} else {
					v = string(tv)
				}
			}
			m[string(fd.Name)] = v
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func wantsSingleObject(r *http.Request) bool {
	return strings.Contains(r.Header.Get("Accept"), "application/vnd.pgrst.object+json")
}

func parsePrefer(r *http.Request) map[string]string {
	res := map[string]string{}
	for _, h := range r.Header.Values("Prefer") {
		for _, tok := range strings.Split(h, ",") {
			tok = strings.TrimSpace(tok)
			if tok == "" {
				continue
			}
			if eq := strings.IndexByte(tok, '='); eq >= 0 {
				res[strings.TrimSpace(tok[:eq])] = strings.TrimSpace(tok[eq+1:])
			} else {
				res[tok] = "true"
			}
		}
	}
	return res
}

func writePostgrestResult(w http.ResponseWriter, r *http.Request, status int, result []map[string]any) {
	if wantsSingleObject(r) {
		if len(result) == 0 {
			writePgrstError(w, http.StatusNotAcceptable, "PGRST116", "The result contains 0 rows")
			return
		}
		if len(result) > 1 {
			writePgrstError(w, http.StatusNotAcceptable, "PGRST116", fmt.Sprintf("The result contains %d rows", len(result)))
			return
		}
		writeJSON(w, status, result[0])
		return
	}
	writeJSON(w, status, result)
}

func (s *Server) handleRestSelect(w http.ResponseWriter, r *http.Request) {
	spec, auth, ok := s.lookupTableAndAuth(w, r, false)
	if !ok {
		return
	}
	q := r.URL.Query()
	cols, err := parseSelectCols(spec, q.Get("select"))
	if err != nil {
		writePgrstError(w, http.StatusBadRequest, "PGRST204", err.Error())
		return
	}
	whereSQL, args, err := buildWhereFromQuery(spec, auth, q)
	if err != nil {
		writePgrstError(w, http.StatusBadRequest, "PGRST100", err.Error())
		return
	}
	prefer := parsePrefer(r)
	countExact := prefer["count"] == "exact"
	var totalCount int64
	if countExact || r.Method == http.MethodHead {
		countSQL := fmt.Sprintf("SELECT count(*) FROM %s WHERE %s", spec.Name, whereSQL)
		if err := s.db.QueryRow(r.Context(), countSQL, args...).Scan(&totalCount); err != nil {
			writePgrstError(w, http.StatusInternalServerError, "XX000", "query_failed")
			return
		}
		if r.Method == http.MethodHead {
			if totalCount == 0 {
				w.Header().Set("Content-Range", "*/0")
			} else {
				w.Header().Set("Content-Range", fmt.Sprintf("0-%d/%d", totalCount-1, totalCount))
			}
			w.WriteHeader(http.StatusOK)
			return
		}
	}

	orderSQL, err := buildOrderClause(spec, q.Get("order"))
	if err != nil {
		writePgrstError(w, http.StatusBadRequest, "PGRST100", err.Error())
		return
	}
	limitSQL := ""
	if l := q.Get("limit"); l != "" {
		if n, err := strconv.Atoi(l); err == nil && n >= 0 {
			limitSQL = fmt.Sprintf(" LIMIT %d", n)
		}
	}
	offsetSQL := ""
	if o := q.Get("offset"); o != "" {
		if n, err := strconv.Atoi(o); err == nil && n >= 0 {
			offsetSQL = fmt.Sprintf(" OFFSET %d", n)
		}
	}

	sqlQuery := fmt.Sprintf("SELECT %s FROM %s WHERE %s%s%s%s", strings.Join(cols, ", "), spec.Name, whereSQL, orderSQL, limitSQL, offsetSQL)
	rows, err := s.db.Query(r.Context(), sqlQuery, args...)
	if err != nil {
		writePgrstError(w, http.StatusBadRequest, "42601", err.Error())
		return
	}
	result, err := scanRowsToMaps(rows)
	if err != nil {
		writePgrstError(w, http.StatusInternalServerError, "XX000", err.Error())
		return
	}
	if countExact {
		if len(result) == 0 {
			w.Header().Set("Content-Range", fmt.Sprintf("*/%d", totalCount))
		} else {
			w.Header().Set("Content-Range", fmt.Sprintf("0-%d/%d", len(result)-1, totalCount))
		}
	}
	writePostgrestResult(w, r, http.StatusOK, result)
}

func (s *Server) checkNotesQuota(ctx context.Context, pubkey string, pendingNewNotes int, pendingNewBytes int64) error {
	if s.isProAccount(ctx, pubkey) {
		return nil
	}
	var noteCount int
	var totalBytes, imageBytes int64
	var exceededSince *time.Time
	_ = s.db.QueryRow(ctx, `
		SELECT note_count, total_bytes, image_bytes, quota_exceeded_since FROM pubkey_quotas WHERE user_pubkey = $1
	`, pubkey).Scan(&noteCount, &totalBytes, &imageBytes, &exceededSince)
	if exceededSince != nil && time.Since(*exceededSince) > 90*24*time.Hour {
		return fmt.Errorf("Sync frozen: quota exceeded for over 90 days")
	}
	if int64(noteCount+pendingNewNotes) > int64(s.cfg.MaxNotesPerAccount) {
		return fmt.Errorf("Quota exceeded: maximum notes reached")
	}
	if totalBytes+pendingNewBytes > s.cfg.FreeMaxTotalBytes {
		return fmt.Errorf("Quota exceeded: storage limit reached")
	}
	return nil
}

func (s *Server) handleRestInsert(w http.ResponseWriter, r *http.Request) {
	spec, auth, ok := s.lookupTableAndAuth(w, r, true)
	if !ok {
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 16<<20))
	if err != nil {
		writePgrstError(w, http.StatusBadRequest, "PGRST102", "invalid body")
		return
	}
	trimmed := strings.TrimSpace(string(raw))
	var rowsIn []map[string]any
	if strings.HasPrefix(trimmed, "[") {
		if err := json.Unmarshal([]byte(trimmed), &rowsIn); err != nil {
			writePgrstError(w, http.StatusBadRequest, "PGRST102", "invalid json array")
			return
		}
	} else {
		var single map[string]any
		if err := json.Unmarshal([]byte(trimmed), &single); err != nil {
			writePgrstError(w, http.StatusBadRequest, "PGRST102", "invalid json object")
			return
		}
		rowsIn = []map[string]any{single}
	}
	if len(rowsIn) == 0 {
		writeJSON(w, http.StatusCreated, []any{})
		return
	}

	if spec.Name == "notes" {
		var byteSum int64
		for _, row := range rowsIn {
			if ct, ok := row["ciphertext"].(string); ok {
				byteSum += int64(len(ct))
			}
		}
		if err := s.checkNotesQuota(r.Context(), auth.Pubkey, len(rowsIn), byteSum); err != nil {
			writePgrstError(w, http.StatusForbidden, "P0001", err.Error())
			return
		}
	}

	prefer := parsePrefer(r)
	q := r.URL.Query()
	conflictRaw := q.Get("on_conflict")
	resolution := prefer["resolution"]
	ignoreDuplicates := resolution == "ignore-duplicates"
	mergeDuplicates := resolution == "merge-duplicates"

	var conflictCols []string
	if conflictRaw != "" {
		for _, c := range strings.Split(conflictRaw, ",") {
			c = strings.TrimSpace(c)
			if _, exists := spec.AllowedCols[c]; exists {
				conflictCols = append(conflictCols, c)
			}
		}
	} else if ignoreDuplicates || mergeDuplicates {
		conflictCols = spec.PKCols
	}

	// Compute union of columns across rowsIn
	colSet := map[string]bool{}
	cols := []string{}
	for _, row := range rowsIn {
		if spec.OwnerCol != "" {
			if provided, exists := row[spec.OwnerCol]; exists {
				if ps, _ := provided.(string); ps != "" && ps != auth.Pubkey {
					writePgrstError(w, http.StatusForbidden, "42501", "new row violates row-level security policy")
					return
				}
			}
			row[spec.OwnerCol] = auth.Pubkey
		}
		for k := range row {
			if _, ok := spec.AllowedCols[k]; !ok {
				continue
			}
			if k == "changed_at" {
				continue // trigger-owned
			}
			if !colSet[k] {
				colSet[k] = true
				cols = append(cols, k)
			}
		}
	}
	if len(cols) == 0 {
		writePgrstError(w, http.StatusBadRequest, "PGRST102", "no valid columns")
		return
	}

	b := &sqlBuilder{}
	valueGroups := make([]string, 0, len(rowsIn))
	for _, row := range rowsIn {
		placeholders := make([]string, 0, len(cols))
		for _, c := range cols {
			val, exists := row[c]
			if !exists {
				placeholders = append(placeholders, "DEFAULT")
				continue
			}
			if val == nil {
				placeholders = append(placeholders, "NULL")
				continue
			}
			pgType := spec.AllowedCols[c]
			if pgType == "jsonb" {
				jb, _ := json.Marshal(val)
				placeholders = append(placeholders, b.addArg(string(jb))+"::jsonb")
			} else if pgType == "uuid" || pgType == "timestamptz" || pgType == "int" || pgType == "bigint" || pgType == "bool" || pgType == "text" {
				placeholders = append(placeholders, b.addArg(val))
			} else {
				placeholders = append(placeholders, b.addArg(val))
			}
		}
		valueGroups = append(valueGroups, "("+strings.Join(placeholders, ", ")+")")
	}

	conflictSQL := ""
	if len(conflictCols) > 0 {
		if ignoreDuplicates {
			conflictSQL = " ON CONFLICT (" + strings.Join(conflictCols, ", ") + ") DO NOTHING"
		} else if mergeDuplicates {
			updates := []string{}
			conflictSet := map[string]bool{}
			for _, c := range conflictCols {
				conflictSet[c] = true
			}
			for _, c := range cols {
				if conflictSet[c] || c == spec.OwnerCol {
					continue
				}
				updates = append(updates, fmt.Sprintf("%s = EXCLUDED.%s", c, c))
			}
			if len(updates) == 0 {
				conflictSQL = " ON CONFLICT (" + strings.Join(conflictCols, ", ") + ") DO NOTHING"
			} else {
				whereGuard := ""
				if spec.OwnerCol != "" {
					whereGuard = fmt.Sprintf(" WHERE %s.%s = EXCLUDED.%s", spec.Name, spec.OwnerCol, spec.OwnerCol)
				}
				conflictSQL = " ON CONFLICT (" + strings.Join(conflictCols, ", ") + ") DO UPDATE SET " + strings.Join(updates, ", ") + whereGuard
			}
		}
	}

	returnRep := prefer["return"] == "representation" || q.Get("select") != ""
	returningSQL := ""
	if returnRep {
		retCols, err := parseSelectCols(spec, q.Get("select"))
		if err != nil {
			writePgrstError(w, http.StatusBadRequest, "PGRST204", err.Error())
			return
		}
		returningSQL = " RETURNING " + strings.Join(retCols, ", ")
	}

	sqlQuery := fmt.Sprintf("INSERT INTO %s (%s) VALUES %s%s%s", spec.Name, strings.Join(cols, ", "), strings.Join(valueGroups, ", "), conflictSQL, returningSQL)

	if returnRep {
		rows, err := s.db.Query(r.Context(), sqlQuery, b.args...)
		if err != nil {
			writePgrstError(w, http.StatusConflict, "23505", err.Error())
			return
		}
		res, err := scanRowsToMaps(rows)
		if err != nil {
			writePgrstError(w, http.StatusInternalServerError, "XX000", err.Error())
			return
		}
		if spec.Name == "notes" {
			_ = s.recalculateQuota(r.Context(), auth.Pubkey, nil)
			s.events.Publish(auth.Pubkey, `{"table":"notes","op":"insert"}`)
		} else if spec.Name == "user_settings" {
			s.events.Publish(auth.Pubkey, `{"table":"user_settings","op":"insert"}`)
		}
		writePostgrestResult(w, r, http.StatusCreated, res)
		return
	}

	if _, err := s.db.Exec(r.Context(), sqlQuery, b.args...); err != nil {
		writePgrstError(w, http.StatusConflict, "23505", err.Error())
		return
	}
	if spec.Name == "notes" {
		_ = s.recalculateQuota(r.Context(), auth.Pubkey, nil)
		s.events.Publish(auth.Pubkey, `{"table":"notes","op":"insert"}`)
	} else if spec.Name == "user_settings" {
		s.events.Publish(auth.Pubkey, `{"table":"user_settings","op":"insert"}`)
	}
	w.WriteHeader(http.StatusCreated)
}

func (s *Server) handleRestUpdate(w http.ResponseWriter, r *http.Request) {
	spec, auth, ok := s.lookupTableAndAuth(w, r, true)
	if !ok {
		return
	}
	var patch map[string]any
	if err := decodeJSON(r, &patch); err != nil {
		writePgrstError(w, http.StatusBadRequest, "PGRST102", "invalid json")
		return
	}

	b := &sqlBuilder{}
	sets := []string{}
	for k, v := range patch {
		pgType, allowed := spec.AllowedCols[k]
		if !allowed || k == spec.OwnerCol || k == "changed_at" {
			continue
		}
		if v == nil {
			sets = append(sets, fmt.Sprintf("%s = NULL", k))
			continue
		}
		if pgType == "jsonb" {
			jb, _ := json.Marshal(v)
			sets = append(sets, fmt.Sprintf("%s = %s::jsonb", k, b.addArg(string(jb))))
		} else {
			sets = append(sets, fmt.Sprintf("%s = %s", k, b.addArg(v)))
		}
	}
	if len(sets) == 0 {
		writePgrstError(w, http.StatusBadRequest, "PGRST102", "empty update")
		return
	}

	// Append WHERE filters using the same sqlBuilder so $N numbers line up seamlessly
	q := r.URL.Query()
	clauses := []string{}
	if spec.OwnerCol != "" {
		clauses = append(clauses, fmt.Sprintf("%s = %s", spec.OwnerCol, b.addArg(auth.Pubkey)))
	}
	reserved := map[string]bool{"select": true, "order": true, "limit": true, "offset": true, "on_conflict": true}
	for k, vals := range q {
		if reserved[k] {
			continue
		}
		for _, v := range vals {
			if k == "or" {
				c, err := b.buildLogicGroup(spec, " OR ", v)
				if err != nil {
					writePgrstError(w, http.StatusBadRequest, "PGRST100", err.Error())
					return
				}
				if c != "" {
					clauses = append(clauses, "("+c+")")
				}
				continue
			}
			if k == "and" {
				c, err := b.buildLogicGroup(spec, " AND ", v)
				if err != nil {
					writePgrstError(w, http.StatusBadRequest, "PGRST100", err.Error())
					return
				}
				if c != "" {
					clauses = append(clauses, "("+c+")")
				}
				continue
			}
			c, err := b.buildCondition(spec, k, v)
			if err != nil {
				writePgrstError(w, http.StatusBadRequest, "PGRST100", err.Error())
				return
			}
			clauses = append(clauses, c)
		}
	}

	prefer := parsePrefer(r)
	returnRep := prefer["return"] == "representation" || q.Get("select") != ""
	returningSQL := ""
	if returnRep {
		retCols, err := parseSelectCols(spec, q.Get("select"))
		if err != nil {
			writePgrstError(w, http.StatusBadRequest, "PGRST204", err.Error())
			return
		}
		returningSQL = " RETURNING " + strings.Join(retCols, ", ")
	}

	sqlQuery := fmt.Sprintf("UPDATE %s SET %s WHERE %s%s", spec.Name, strings.Join(sets, ", "), strings.Join(clauses, " AND "), returningSQL)
	if returnRep {
		rows, err := s.db.Query(r.Context(), sqlQuery, b.args...)
		if err != nil {
			writePgrstError(w, http.StatusBadRequest, "42601", err.Error())
			return
		}
		res, err := scanRowsToMaps(rows)
		if err != nil {
			writePgrstError(w, http.StatusInternalServerError, "XX000", err.Error())
			return
		}
		if spec.Name == "notes" && len(res) > 0 {
			_ = s.recalculateQuota(r.Context(), auth.Pubkey, nil)
			s.events.Publish(auth.Pubkey, `{"table":"notes","op":"update"}`)
		} else if spec.Name == "user_settings" && len(res) > 0 {
			s.events.Publish(auth.Pubkey, `{"table":"user_settings","op":"update"}`)
		}
		writePostgrestResult(w, r, http.StatusOK, res)
		return
	}

	tag, err := s.db.Exec(r.Context(), sqlQuery, b.args...)
	if err != nil {
		writePgrstError(w, http.StatusBadRequest, "42601", err.Error())
		return
	}
	if spec.Name == "notes" && tag.RowsAffected() > 0 {
		_ = s.recalculateQuota(r.Context(), auth.Pubkey, nil)
		s.events.Publish(auth.Pubkey, `{"table":"notes","op":"update"}`)
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleRestDelete(w http.ResponseWriter, r *http.Request) {
	spec, auth, ok := s.lookupTableAndAuth(w, r, true)
	if !ok {
		return
	}
	q := r.URL.Query()
	whereSQL, args, err := buildWhereFromQuery(spec, auth, q)
	if err != nil {
		writePgrstError(w, http.StatusBadRequest, "PGRST100", err.Error())
		return
	}
	prefer := parsePrefer(r)
	returnRep := prefer["return"] == "representation" || q.Get("select") != ""
	returningSQL := ""
	if returnRep {
		retCols, err := parseSelectCols(spec, q.Get("select"))
		if err != nil {
			writePgrstError(w, http.StatusBadRequest, "PGRST204", err.Error())
			return
		}
		returningSQL = " RETURNING " + strings.Join(retCols, ", ")
	}
	sqlQuery := fmt.Sprintf("DELETE FROM %s WHERE %s%s", spec.Name, whereSQL, returningSQL)
	if returnRep {
		rows, err := s.db.Query(r.Context(), sqlQuery, args...)
		if err != nil {
			writePgrstError(w, http.StatusBadRequest, "42601", err.Error())
			return
		}
		res, err := scanRowsToMaps(rows)
		if err != nil {
			writePgrstError(w, http.StatusInternalServerError, "XX000", err.Error())
			return
		}
		if spec.Name == "notes" {
			_ = s.recalculateQuota(r.Context(), auth.Pubkey, nil)
		}
		writePostgrestResult(w, r, http.StatusOK, res)
		return
	}
	if _, err := s.db.Exec(r.Context(), sqlQuery, args...); err != nil {
		writePgrstError(w, http.StatusBadRequest, "42601", err.Error())
		return
	}
	if spec.Name == "notes" {
		_ = s.recalculateQuota(r.Context(), auth.Pubkey, nil)
	}
	w.WriteHeader(http.StatusNoContent)
}
