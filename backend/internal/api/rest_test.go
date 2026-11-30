package api

import (
	"net/url"
	"strings"
	"testing"
)

func TestPostgrestWhereAndLogicParser(t *testing.T) {
	spec := tables["notes"]
	auth := AuthInfo{Pubkey: strings.Repeat("a", 64)}

	q := url.Values{
		"or":         []string{"(changed_at.gt.2026-01-01T00:00:00Z,and(changed_at.eq.2026-01-01T00:00:00Z,id.gt.11111111-1111-4111-8111-111111111111))"},
		"deleted_at": []string{"is.null"},
	}
	whereSQL, args, err := buildWhereFromQuery(spec, auth, q)
	if err != nil {
		t.Fatalf("buildWhereFromQuery failed: %v", err)
	}
	if !strings.Contains(whereSQL, "user_pubkey = $1") {
		t.Fatalf("expected user_pubkey isolation guard in %q", whereSQL)
	}
	if !strings.Contains(whereSQL, "deleted_at IS NULL") {
		t.Fatalf("expected deleted_at IS NULL in %q", whereSQL)
	}
	if !strings.Contains(whereSQL, "changed_at > $2::timestamptz OR (changed_at = $3::timestamptz AND id > $4::uuid)") {
		t.Fatalf("unexpected cursor clause in %q", whereSQL)
	}
	if len(args) != 4 {
		t.Fatalf("expected 4 bind args, got %d", len(args))
	}

	// Invalid column must fail cleanly
	if _, _, err := buildWhereFromQuery(spec, auth, url.Values{"bogus_col": []string{"eq.1"}}); err == nil {
		t.Fatalf("expected error for invalid column")
	}

	orderSQL, err := buildOrderClause(spec, "changed_at.asc,id.asc.nullslast")
	if err != nil || orderSQL != " ORDER BY changed_at ASC, id ASC NULLS LAST" {
		t.Fatalf("unexpected orderSQL: %q err=%v", orderSQL, err)
	}
}
