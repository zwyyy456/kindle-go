package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"html"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	txtconfig "github.com/flashdict/kindle2flashdict/internal/config"
	"github.com/flashdict/kindle2flashdict/internal/generation"
	"github.com/flashdict/kindle2flashdict/internal/library"
	"github.com/flashdict/kindle2flashdict/internal/proofread"
	appsettings "github.com/flashdict/kindle2flashdict/internal/settings"
	"github.com/flashdict/kindle2flashdict/internal/store"
	"github.com/flashdict/kindle2flashdict/internal/task"
)

func TestWebAssetsAreEmbeddedAndScopedToWebMux(t *testing.T) {
	handler, _, _, _ := newHTTPTestHandler(t)
	web := handler.WebMux()

	for _, test := range []struct {
		path        string
		contentType string
		body        string
	}{
		{path: "/static/web.css", contentType: "text/css", body: "font-family"},
		{path: "/static/task-poll.js", contentType: "javascript", body: "data-task-status"},
	} {
		response := httptest.NewRecorder()
		web.ServeHTTP(response, httptest.NewRequest(http.MethodGet, test.path, nil))
		if response.Code != http.StatusOK || !strings.Contains(response.Header().Get("Content-Type"), test.contentType) || !strings.Contains(response.Body.String(), test.body) {
			t.Fatalf("GET %s = %d, content-type %q, body %q", test.path, response.Code, response.Header().Get("Content-Type"), response.Body.String())
		}
	}

	page := httptest.NewRecorder()
	web.ServeHTTP(page, httptest.NewRequest(http.MethodGet, "/books", nil))
	if page.Code != http.StatusOK || !strings.Contains(page.Body.String(), `href="/static/web.css"`) || strings.Contains(page.Body.String(), "<style>") {
		t.Fatalf("books page did not use external embedded styles: %d, %q", page.Code, page.Body.String())
	}

	for name, mux := range map[string]http.Handler{
		"template outside static subtree": web,
		"static asset on Kindle mux":      handler.KindleMux(),
	} {
		path := "/static/templates/books.html"
		if name == "static asset on Kindle mux" {
			path = "/static/web.css"
		}
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		if response.Code != http.StatusNotFound {
			t.Fatalf("%s status = %d, body = %q", name, response.Code, response.Body.String())
		}
	}
}

func TestWebMuxUsesMethodAwareRoutes(t *testing.T) {
	handler, _, _, _ := newHTTPTestHandler(t)
	for _, test := range []struct {
		method string
		path   string
		status int
	}{
		{method: http.MethodPost, path: "/books", status: http.StatusMethodNotAllowed},
		{method: http.MethodGet, path: "/tasks/missing/cancel", status: http.StatusMethodNotAllowed},
		{method: http.MethodGet, path: "/books/missing/delete", status: http.StatusMethodNotAllowed},
		{method: http.MethodGet, path: "/books/too/many/segments", status: http.StatusNotFound},
	} {
		response := httptest.NewRecorder()
		handler.WebMux().ServeHTTP(response, httptest.NewRequest(test.method, test.path, nil))
		if response.Code != test.status {
			t.Fatalf("%s %s status = %d, want %d", test.method, test.path, response.Code, test.status)
		}
	}
}

func TestWebImportUsesBooksRouteAndPRG(t *testing.T) {
	handler, service, _, _ := newHTTPTestHandler(t)
	request := multipartRequest(t, "/books/import", "book.txt", "正文")
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, request)
	if response.Code != http.StatusSeeOther {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	location := response.Header().Get("Location")
	if !strings.HasPrefix(location, "/books/") {
		t.Fatalf("location = %q", location)
	}
	detail := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(detail, httptest.NewRequest(http.MethodGet, location, nil))
	if detail.Code != http.StatusOK || !strings.Contains(detail.Body.String(), "Generate") {
		t.Fatalf("detail = %d, %q", detail.Code, detail.Body.String())
	}
	books := allHTTPTestBooks(t, service)
	if len(books) != 1 {
		t.Fatalf("books = %d", len(books))
	}

	old := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(old, httptest.NewRequest(http.MethodPost, "/upload", nil))
	if old.Code != http.StatusNotFound {
		t.Fatalf("legacy upload status = %d", old.Code)
	}
}

func TestWebInternalErrorHidesDetailsAndLogsThem(t *testing.T) {
	handler, _, _, storage := newHTTPTestHandler(t)
	var logs bytes.Buffer
	handler.Logger = log.New(&logs, "", 0)
	if err := storage.Close(); err != nil {
		t.Fatal(err)
	}

	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/books", nil))
	if response.Code != http.StatusInternalServerError || !strings.Contains(response.Body.String(), "Internal server error") || strings.Contains(response.Body.String(), "database is closed") {
		t.Fatalf("internal error response = %d, %q", response.Code, response.Body.String())
	}
	if !strings.Contains(logs.String(), "path=/books") || !strings.Contains(logs.String(), "database is closed") {
		t.Fatalf("internal error log = %q", logs.String())
	}
}

func TestWebActionInternalErrorHidesDetailsAndLogsThem(t *testing.T) {
	handler, _, _, storage := newHTTPTestHandler(t)
	var logs bytes.Buffer
	handler.Logger = log.New(&logs, "", 0)
	if err := storage.Close(); err != nil {
		t.Fatal(err)
	}

	form := url.Values{"confirm": {"delete"}}
	request := httptest.NewRequest(http.MethodPost, "/books/book-1/delete", strings.NewReader(form.Encode()))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, request)
	location := response.Header().Get("Location")
	if response.Code != http.StatusSeeOther || strings.Contains(location, "database+is+closed") || !strings.Contains(location, "Book+deletion+failed") {
		t.Fatalf("action error response = %d, %q", response.Code, location)
	}
	if !strings.Contains(logs.String(), "path=/books/book-1/delete") || !strings.Contains(logs.String(), "database is closed") {
		t.Fatalf("action error log = %q", logs.String())
	}
}

func TestCandidateDecisionInternalErrorReturns500AndLogsThem(t *testing.T) {
	handler, _, _, storage := newHTTPTestHandler(t)
	var logs bytes.Buffer
	handler.Logger = log.New(&logs, "", 0)
	if err := storage.Close(); err != nil {
		t.Fatal(err)
	}

	form := url.Values{"decision": {"reject"}}
	request := httptest.NewRequest(http.MethodPost, "/candidates/candidate-1/decision", strings.NewReader(form.Encode()))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, request)
	if response.Code != http.StatusInternalServerError || !strings.Contains(response.Body.String(), "Internal server error") || strings.Contains(response.Body.String(), "database is closed") {
		t.Fatalf("candidate action error response = %d, %q", response.Code, response.Body.String())
	}
	if !strings.Contains(logs.String(), "path=/candidates/candidate-1/decision") || !strings.Contains(logs.String(), "database is closed") {
		t.Fatalf("candidate action error log = %q", logs.String())
	}
}

func TestCandidateDecisionNotFoundReturns404(t *testing.T) {
	handler, _, _, _ := newHTTPTestHandler(t)
	form := url.Values{"decision": {"reject"}}
	request := httptest.NewRequest(http.MethodPost, "/candidates/missing/decision", strings.NewReader(form.Encode()))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, request)
	if response.Code != http.StatusNotFound {
		t.Fatalf("candidate not found response = %d, %q", response.Code, response.Body.String())
	}
}

func TestImportAndDownloadLogsContainOnlyFileMetadata(t *testing.T) {
	handler, service, _, _ := newHTTPTestHandler(t)
	var output bytes.Buffer
	handler.Logger = log.New(&output, "", 0)
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, multipartRequest(t, "/books/import", "private-path-name.txt", "sensitive正文"))
	if response.Code != http.StatusSeeOther {
		t.Fatalf("import status = %d", response.Code)
	}
	books := allHTTPTestBooks(t, service)
	if len(books) != 1 {
		t.Fatalf("books = %#v", books)
	}
	download := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(download, httptest.NewRequest(http.MethodGet, "/files/"+books[0].Original.ID+"/download", nil))
	if download.Code != http.StatusOK {
		t.Fatalf("download status = %d", download.Code)
	}
	logged := output.String()
	if !strings.Contains(logged, "file event=import") || !strings.Contains(logged, "file event=download") || !strings.Contains(logged, "file_id="+books[0].Original.ID) || !strings.Contains(logged, "size_bytes=") {
		t.Fatalf("file logs = %q", logged)
	}
	if strings.Contains(logged, "private-path-name") || strings.Contains(logged, "sensitive正文") {
		t.Fatalf("file logs exposed name or content: %q", logged)
	}
}

func TestWebDuplicateConfirmationIsOneTime(t *testing.T) {
	handler, service, _, _ := newHTTPTestHandler(t)
	for index := 0; index < 2; index++ {
		response := httptest.NewRecorder()
		handler.WebMux().ServeHTTP(response, multipartRequest(t, "/books/import", "book.txt", "same"))
		if response.Code != http.StatusSeeOther {
			t.Fatalf("import %d status = %d", index, response.Code)
		}
		if index == 0 {
			continue
		}
		location, err := url.Parse(response.Header().Get("Location"))
		if err != nil {
			t.Fatal(err)
		}
		token := location.Query().Get("duplicate")
		if token == "" {
			t.Fatalf("duplicate location = %q", location)
		}
		form := url.Values{"action": {"import"}}
		confirm := httptest.NewRequest(http.MethodPost, "/books/import/"+token+"/confirm", strings.NewReader(form.Encode()))
		confirm.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		confirmed := httptest.NewRecorder()
		handler.WebMux().ServeHTTP(confirmed, confirm)
		if confirmed.Code != http.StatusSeeOther {
			t.Fatalf("confirm status = %d", confirmed.Code)
		}
		replayRequest := httptest.NewRequest(http.MethodPost, "/books/import/"+token+"/confirm", strings.NewReader(form.Encode()))
		replayRequest.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		replayed := httptest.NewRecorder()
		handler.WebMux().ServeHTTP(replayed, replayRequest)
		if replayed.Code != http.StatusSeeOther || !strings.Contains(replayed.Header().Get("Location"), "invalid") {
			t.Fatalf("replay location = %q", replayed.Header().Get("Location"))
		}
	}
	books := allHTTPTestBooks(t, service)
	if len(books) != 2 {
		t.Fatalf("books = %d", len(books))
	}
}

func TestWebImportMapsHardLimitToRequestEntityTooLarge(t *testing.T) {
	handler, _, _, _ := newHTTPTestHandler(t)
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, multipartRequest(t, "/books/import", "book.txt", strings.Repeat("x", int(library.MaxTXTBytes+1))))
	if response.Code != http.StatusRequestEntityTooLarge || !strings.Contains(response.Body.String(), "upload_too_large") {
		t.Fatalf("status = %d, body = %q", response.Code, response.Body.String())
	}
}

func TestWebGenerateCreatesTaskAndLegacyConvertRouteIsGone(t *testing.T) {
	handler, service, taskService, _ := newHTTPTestHandler(t)
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "book.txt", Reader: strings.NewReader("第一章\n正文")})
	if err != nil {
		t.Fatal(err)
	}
	form := url.Values{"format": {"epub"}, "title": {"任务标题"}}
	request := httptest.NewRequest(http.MethodPost, "/books/"+result.Book.ID+"/generate", strings.NewReader(form.Encode()))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, request)
	if response.Code != http.StatusSeeOther || !strings.Contains(response.Header().Get("Location"), "queued") {
		t.Fatalf("generate response = %d, %q", response.Code, response.Header().Get("Location"))
	}
	tasks, err := taskService.List(context.Background(), result.Book.ID)
	if err != nil || len(tasks) != 1 || tasks[0].Status != task.Queued || tasks[0].Type != task.GenerateEPUB {
		t.Fatalf("tasks = %#v, %v", tasks, err)
	}
	status := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(status, httptest.NewRequest(http.MethodGet, "/tasks/"+tasks[0].ID+"/status", nil))
	if status.Code != http.StatusOK || !strings.Contains(status.Body.String(), `"status":"queued"`) {
		t.Fatalf("task status = %d, %q", status.Code, status.Body.String())
	}
	canceled := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(canceled, httptest.NewRequest(http.MethodPost, "/tasks/"+tasks[0].ID+"/cancel", nil))
	if canceled.Code != http.StatusSeeOther {
		t.Fatalf("cancel status = %d", canceled.Code)
	}
	retried := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(retried, httptest.NewRequest(http.MethodPost, "/tasks/"+tasks[0].ID+"/retry", nil))
	if retried.Code != http.StatusSeeOther {
		t.Fatalf("retry status = %d", retried.Code)
	}
	tasks, err = taskService.List(context.Background(), result.Book.ID)
	if err != nil || len(tasks) != 2 || tasks[0].RetryOfTaskID != tasks[1].ID || tasks[0].Status != task.Queued || tasks[1].Status != task.Canceled {
		t.Fatalf("tasks after retry = %#v, %v", tasks, err)
	}
	legacy := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(legacy, httptest.NewRequest(http.MethodPost, "/convert", strings.NewReader(form.Encode())))
	if legacy.Code != http.StatusNotFound {
		t.Fatalf("legacy convert status = %d", legacy.Code)
	}
}

func TestBookDetailDisplaysArtifactProvenanceAndParameters(t *testing.T) {
	handler, service, taskService, storage := newHTTPTestHandler(t)
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "source.txt", Reader: strings.NewReader("正文")})
	if err != nil {
		t.Fatal(err)
	}
	parameters, err := json.Marshal(generation.Parameters{
		SchemaVersion: 1, InputFormat: "txt", OutputFormat: "epub",
		Metadata: txtconfig.MetadataConfig{Title: "产物标题", Author: "作者", Language: "zh-CN"},
		TXT: txtconfig.TXTConfig{
			H1Regex: "^H1$", H2Regex: "^H2$", SplitLevel: 2, MergeLines: true, TrimBlankLines: true,
			DropRegex: []string{"^广告$"}, Replace: []txtconfig.ReplaceRule{{Pattern: "错字", With: "正字"}},
		},
		Style: txtconfig.Style{LineHeight: 1.7, ParagraphIndent: "2em", ParagraphSpacing: "0", TextAlign: "justify"},
		Cover: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	created, err := taskService.Create(context.Background(), task.CreateRequest{
		BookID: result.Book.ID, Type: task.GenerateEPUB, InputFileID: result.Book.Original.ID, ParametersJSON: string(parameters),
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok, err := storage.ClaimNextTask(context.Background(), []string{string(task.GenerateEPUB)}, time.Now()); err != nil || !ok {
		t.Fatalf("claim task = %v, %v", ok, err)
	}
	workRel := filepath.ToSlash(filepath.Join("work", created.ID, "artifact.epub"))
	workPath, err := storage.ResolveRel(workRel)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(workPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(workPath, []byte("artifact"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := storage.CommitArtifact(context.Background(), store.ArtifactCommit{
		BookID: result.Book.ID, SourceFileID: result.Book.Original.ID, TaskID: created.ID,
		Format: "epub", DisplayName: "artifact.epub", WorkRelPath: workRel, ParametersJSON: string(parameters), CreatedAt: time.Now(),
	}); err != nil {
		t.Fatal(err)
	}

	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/books/"+result.Book.ID, nil))
	body := response.Body.String()
	for _, want := range []string{
		"Latest generated files", "Latest EPUB", "All files", "Source:", "source.txt", "/tasks/" + created.ID, "Parameters", "Input/output: TXT → EPUB", "产物标题",
		"H1 regex: ^H1$", "H2 regex: ^H2$", "^广告$", "错字", "正字",
	} {
		if response.Code != http.StatusOK || !strings.Contains(body, want) {
			t.Fatalf("book detail = %d, missing %q in %s", response.Code, want, body)
		}
	}
}

func TestParameterSummaryUsesStrictDecodersAndShowsEmptyRules(t *testing.T) {
	for _, test := range []struct {
		name string
		kind task.Type
		raw  string
	}{
		{name: "generation", kind: task.GenerateEPUB, raw: `{"version":1,"unexpected":true}`},
		{name: "revision", kind: task.BuildRevisionTXT, raw: `{"version":1,"unexpected":true}`},
	} {
		t.Run(test.name, func(t *testing.T) {
			got := parameterSummary(test.raw, test.kind, proofread.Run{})
			if len(got) != 1 || got[0] != "Parameter snapshot unavailable" {
				t.Fatalf("summary for unknown fields = %#v", got)
			}
		})
	}

	summary := generationParameterSummary(generation.Parameters{})
	joined := strings.Join(summary, "\n")
	if !strings.Contains(joined, "Drop rules: None") || !strings.Contains(joined, "Replace rules: None") {
		t.Fatalf("empty rule summary = %#v", summary)
	}
}

func TestTaskDetailAndJSONExposePersistedEventTimeline(t *testing.T) {
	handler, service, taskService, _ := newHTTPTestHandler(t)
	created, err := service.Import(context.Background(), library.ImportRequest{Filename: "events.txt", Reader: strings.NewReader("正文")})
	if err != nil {
		t.Fatal(err)
	}
	value, err := taskService.Create(context.Background(), task.CreateRequest{BookID: created.Book.ID, Type: task.GenerateEPUB, InputFileID: created.Book.Original.ID})
	if err != nil {
		t.Fatal(err)
	}

	detail := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(detail, httptest.NewRequest(http.MethodGet, "/tasks/"+value.ID, nil))
	if detail.Code != http.StatusOK || !strings.Contains(detail.Body.String(), "Event timeline") || !strings.Contains(detail.Body.String(), "Task queued") {
		t.Fatalf("task detail = %d %s", detail.Code, detail.Body.String())
	}

	status := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(status, httptest.NewRequest(http.MethodGet, "/tasks/"+value.ID+".json", nil))
	if status.Code != http.StatusOK || !strings.Contains(status.Body.String(), `"events"`) || !strings.Contains(status.Body.String(), `"stage":"queued"`) {
		t.Fatalf("task JSON = %d %s", status.Code, status.Body.String())
	}
}

func TestTaskPagesExposeCancelAndRetryActions(t *testing.T) {
	handler, service, taskService, _ := newHTTPTestHandler(t)
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "actions.txt", Reader: strings.NewReader("正文")})
	if err != nil {
		t.Fatal(err)
	}
	queued, err := taskService.Create(context.Background(), task.CreateRequest{BookID: result.Book.ID, Type: task.GenerateEPUB, InputFileID: result.Book.Original.ID})
	if err != nil {
		t.Fatal(err)
	}
	canceled, err := taskService.Create(context.Background(), task.CreateRequest{BookID: result.Book.ID, Type: task.GenerateAZW3, InputFileID: result.Book.Original.ID})
	if err != nil {
		t.Fatal(err)
	}
	if err := taskService.Cancel(context.Background(), canceled.ID); err != nil {
		t.Fatal(err)
	}

	list := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(list, httptest.NewRequest(http.MethodGet, "/tasks", nil))
	listBody := list.Body.String()
	if list.Code != http.StatusOK || !strings.Contains(listBody, "Actions") || !strings.Contains(listBody, "/tasks/"+queued.ID+"/cancel") || !strings.Contains(listBody, "/tasks/"+canceled.ID+"/retry") {
		t.Fatalf("task list = %d, %s", list.Code, listBody)
	}
	if strings.Contains(listBody, "/tasks/"+queued.ID+"/retry") || strings.Contains(listBody, "/tasks/"+canceled.ID+"/cancel") {
		t.Fatalf("task list exposed invalid actions: %s", listBody)
	}

	queuedDetail := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(queuedDetail, httptest.NewRequest(http.MethodGet, "/tasks/"+queued.ID, nil))
	if queuedDetail.Code != http.StatusOK || !strings.Contains(queuedDetail.Body.String(), "/tasks/"+queued.ID+"/cancel") || strings.Contains(queuedDetail.Body.String(), "/tasks/"+queued.ID+"/retry") {
		t.Fatalf("queued task detail = %d, %s", queuedDetail.Code, queuedDetail.Body.String())
	}

	canceledDetail := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(canceledDetail, httptest.NewRequest(http.MethodGet, "/tasks/"+canceled.ID, nil))
	if canceledDetail.Code != http.StatusOK || !strings.Contains(canceledDetail.Body.String(), "/tasks/"+canceled.ID+"/retry") || strings.Contains(canceledDetail.Body.String(), "/tasks/"+canceled.ID+"/cancel") {
		t.Fatalf("canceled task detail = %d, %s", canceledDetail.Code, canceledDetail.Body.String())
	}
}

func TestWebStartsSingleActiveProofreadTaskWithSettingsSnapshot(t *testing.T) {
	handler, service, taskService, _ := newHTTPTestHandler(t)
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "book.txt", Reader: strings.NewReader("第一章\n正文")})
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/books/"+result.Book.ID+"/proofreads", nil)
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, request)
	if response.Code != http.StatusSeeOther || !strings.Contains(response.Header().Get("Location"), "queued") {
		t.Fatalf("proofread response = %d, %q", response.Code, response.Header().Get("Location"))
	}
	tasks, err := taskService.List(context.Background(), result.Book.ID)
	if err != nil || len(tasks) != 1 || tasks[0].Type != task.Proofread || tasks[0].Status != task.Queued || !strings.Contains(tasks[0].ParametersJSON, `"batch_size":12000`) {
		t.Fatalf("proofread task = %#v, %v", tasks, err)
	}
	duplicate := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(duplicate, httptest.NewRequest(http.MethodPost, "/books/"+result.Book.ID+"/proofreads", nil))
	if duplicate.Code != http.StatusSeeOther || !strings.Contains(duplicate.Header().Get("Location"), "already+has+an+active") {
		t.Fatalf("duplicate proofread = %d, %q", duplicate.Code, duplicate.Header().Get("Location"))
	}
}

func TestWebReviewsCandidatesAndAppendsDecision(t *testing.T) {
	handler, service, taskService, storage := newHTTPTestHandler(t)
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "book.txt", Reader: strings.NewReader("第一章\n错字\n")})
	if err != nil {
		t.Fatal(err)
	}
	created, err := handler.proofreads.Create(context.Background(), result.Book.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok, err := storage.ClaimNextTask(context.Background(), []string{string(task.Proofread)}, time.Now()); err != nil || !ok {
		t.Fatalf("claim proofread = %v, %v", ok, err)
	}
	workRel := filepath.ToSlash(filepath.Join("work", created.ID, "proofread-state"))
	workPath, err := storage.ResolveRel(workRel)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(workPath, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(workPath, "candidates.jsonl"), []byte(`{"candidate_id":"candidate-web","context":"1 第一章\n2 错字"}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	runID := "run-web"
	location := `{"line":2,"start_char":4,"end_char":6}`
	err = storage.CommitProofreadRun(context.Background(), store.ProofreadRunRecord{
		ID: runID, BookID: result.Book.ID, SourceFileID: result.Book.Original.ID, TaskID: created.ID, SourceSHA256: result.Book.Original.SHA256,
		Format: "txt", BatchSize: 12000, Concurrency: 3, EngineVersion: "test", CreatedAt: time.Now(),
	}, []store.ProofreadCandidateRecord{{
		ID: "candidate-web", Kind: "text", LocationJSON: location, ExpectedOriginal: "错字", Category: "wrong_character",
		FirstConfidence: "review", FirstReplacement: "正字", Verification: "review", VerifiedReplacement: "正字", Reason: "上下文待确认",
	}}, workRel, time.Now())
	if err != nil {
		t.Fatal(err)
	}

	detail := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(detail, httptest.NewRequest(http.MethodGet, "/books/"+result.Book.ID, nil))
	if detail.Code != http.StatusOK || !strings.Contains(detail.Body.String(), "/proofreads/"+runID) {
		t.Fatalf("book detail = %d, %q", detail.Code, detail.Body.String())
	}
	reviewURL := "/books/" + result.Book.ID + "/proofreads/" + runID
	review := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(review, httptest.NewRequest(http.MethodGet, reviewURL, nil))
	if review.Code != http.StatusOK || !strings.Contains(review.Body.String(), "candidate-web") || !strings.Contains(review.Body.String(), "1 第一章") {
		t.Fatalf("review = %d, %q", review.Code, review.Body.String())
	}
	form := url.Values{"decision": {"modify"}, "replacement": {"正字"}}
	request := httptest.NewRequest(http.MethodPost, "/candidates/candidate-web/decision", strings.NewReader(form.Encode()))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, request)
	if response.Code != http.StatusSeeOther || !strings.Contains(response.Header().Get("Location"), reviewURL) {
		t.Fatalf("decision = %d, %q", response.Code, response.Header().Get("Location"))
	}
	decisions, err := storage.CandidateDecisions(context.Background(), runID)
	if err != nil || len(decisions) != 1 || decisions[0].Decision != "modify" || decisions[0].Replacement != "正字" {
		t.Fatalf("decisions = %#v, %v", decisions, err)
	}
	revisionResponse := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(revisionResponse, httptest.NewRequest(http.MethodPost, "/proofreads/"+runID+"/revisions", nil))
	if revisionResponse.Code != http.StatusSeeOther || !strings.Contains(revisionResponse.Header().Get("Location"), "revision+task+queued") {
		t.Fatalf("revision response = %d, %q", revisionResponse.Code, revisionResponse.Header().Get("Location"))
	}
	tasks, err := taskService.List(context.Background(), result.Book.ID)
	if err != nil || len(tasks) != 2 || tasks[0].Type != task.BuildRevisionTXT || tasks[0].Status != task.Queued {
		t.Fatalf("revision tasks = %#v, %v", tasks, err)
	}
}

func TestDownloadsUseFileIDAndKindleMuxRemainsReadOnly(t *testing.T) {
	handler, service, _, _ := newHTTPTestHandler(t)
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "book.txt", Reader: strings.NewReader("download body")})
	if err != nil {
		t.Fatal(err)
	}
	download := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(download, httptest.NewRequest(http.MethodGet, "/files/"+result.Book.Original.ID+"/download", nil))
	if download.Code != http.StatusOK || download.Body.String() != "download body" || !strings.Contains(download.Header().Get("Content-Disposition"), "book.txt") {
		t.Fatalf("download = %d, %q, %q", download.Code, download.Body.String(), download.Header().Get("Content-Disposition"))
	}
	legacy := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(legacy, httptest.NewRequest(http.MethodGet, "/download/"+result.Book.ID+"/original", nil))
	if legacy.Code != http.StatusNotFound {
		t.Fatalf("legacy download status = %d", legacy.Code)
	}
	kindleOriginal := httptest.NewRecorder()
	handler.KindleMux().ServeHTTP(kindleOriginal, httptest.NewRequest(http.MethodGet, "/files/"+result.Book.Original.ID+"/download", nil))
	if kindleOriginal.Code != http.StatusNotFound {
		t.Fatalf("Kindle original download status = %d", kindleOriginal.Code)
	}
	kindleMutation := httptest.NewRecorder()
	handler.KindleMux().ServeHTTP(kindleMutation, httptest.NewRequest(http.MethodGet, "/tasks", nil))
	if kindleMutation.Code != http.StatusNotFound {
		t.Fatalf("Kindle task route status = %d", kindleMutation.Code)
	}
}

func TestBookDeletionRequiresConfirmationAndRemovesBook(t *testing.T) {
	handler, service, _, _ := newHTTPTestHandler(t)
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "book.txt", Reader: strings.NewReader("source")})
	if err != nil {
		t.Fatal(err)
	}
	missingConfirmation := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(missingConfirmation, httptest.NewRequest(http.MethodPost, "/books/"+result.Book.ID+"/delete", nil))
	if missingConfirmation.Code != http.StatusBadRequest {
		t.Fatalf("missing confirmation status = %d", missingConfirmation.Code)
	}
	form := url.Values{"confirm": {"delete"}}
	request := httptest.NewRequest(http.MethodPost, "/books/"+result.Book.ID+"/delete", strings.NewReader(form.Encode()))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	deleted := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(deleted, request)
	if deleted.Code != http.StatusSeeOther || !strings.Contains(deleted.Header().Get("Location"), "deleted") {
		t.Fatalf("delete response = %d, %q", deleted.Code, deleted.Header().Get("Location"))
	}
	if _, ok, err := service.GetBook(context.Background(), result.Book.ID); err != nil || ok {
		t.Fatalf("deleted book = %v, %v", ok, err)
	}
}

func TestBookDeletionReportsLibraryPolicyConflict(t *testing.T) {
	handler, service, tasks, _ := newHTTPTestHandler(t)
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "book.txt", Reader: strings.NewReader("source")})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tasks.Create(context.Background(), task.CreateRequest{
		BookID: result.Book.ID, Type: task.GenerateEPUB, InputFileID: result.Book.Original.ID,
	}); err != nil {
		t.Fatal(err)
	}

	form := url.Values{"confirm": {"delete"}}
	request := httptest.NewRequest(http.MethodPost, "/books/"+result.Book.ID+"/delete", strings.NewReader(form.Encode()))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, request)
	if response.Code != http.StatusSeeOther || !strings.Contains(response.Header().Get("Location"), "cancel+them") {
		t.Fatalf("delete conflict = %d, %q", response.Code, response.Header().Get("Location"))
	}
	if _, ok, err := service.GetBook(context.Background(), result.Book.ID); err != nil || !ok {
		t.Fatalf("book after rejected deletion = %v, %v", ok, err)
	}
}

func TestTXTPreviewUsesSubmittedParameters(t *testing.T) {
	handler, service, taskService, _ := newHTTPTestHandler(t)
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "book.txt", Reader: strings.NewReader("第一章 开始\n广告\n正文。")})
	if err != nil {
		t.Fatal(err)
	}
	form := url.Values{
		"title": {`预览 "标题" &`}, "author": {"预览作者"}, "language": {"zh-CN"}, "split_level": {"1"},
		"input_file_id": {result.Book.Original.ID}, "format": {"epub"},
		"cover_present": {"1"}, "merge_lines_present": {"1"}, "trim_blank_lines_present": {"1"},
		"line_height": {"1.9"}, "paragraph_spacing": {"1em"}, "paragraph_indent": {"3em"}, "text_align": {"left"},
		"drop_regex": {`^广告$`}, "replace_json": {`[{"pattern":"正文","with":"内容"}]`},
	}
	request := httptest.NewRequest(http.MethodPost, "/books/"+result.Book.ID+"/txt-preview", strings.NewReader(form.Encode()))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, request)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "utf-8") || !strings.Contains(response.Body.String(), "第一章 开始") || !strings.Contains(response.Body.String(), "dropped 1") {
		t.Fatalf("preview = %d, %q", response.Code, response.Body.String())
	}
	for _, want := range []string{
		`name="title" value="` + html.EscapeString(form.Get("title")) + `"`,
		`name="author" value="预览作者"`, `name="line_height" value="1.9"`,
		`value="` + result.Book.Original.ID + `" selected`,
		`name="format" value="epub" checked`, `name="format" value="azw3" >`,
		`name="cover" value="1" >`, `name="merge_lines" value="1" >`, `name="trim_blank_lines" value="1" >`,
		html.EscapeString(`[{"Pattern":"正文","With":"内容"}]`), `^广告$`, "Queue generation",
	} {
		if !strings.Contains(response.Body.String(), want) {
			t.Fatalf("preview form missing %q", want)
		}
	}
	if strings.Contains(response.Body.String(), "/static/task-poll.js") {
		t.Fatal("preview must not reload and resubmit its POST while a task runs")
	}
	generate := httptest.NewRequest(http.MethodPost, "/books/"+result.Book.ID+"/generate", strings.NewReader(form.Encode()))
	generate.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	queued := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(queued, generate)
	tasks, err := taskService.List(context.Background(), result.Book.ID)
	if err != nil || queued.Code != http.StatusSeeOther || len(tasks) != 1 {
		t.Fatalf("generation after preview = %d, %d tasks, %v", queued.Code, len(tasks), err)
	}
	params, err := generation.ParseParameters(tasks[0].ParametersJSON)
	if err != nil || params.Metadata.Title != form.Get("title") || params.OutputFormat != "epub" || params.Cover || params.TXT.MergeLines || params.TXT.TrimBlankLines || params.Style.LineHeight != 1.9 || len(params.TXT.Replace) != 1 || params.TXT.Replace[0].With != "内容" {
		t.Fatalf("generation parameters did not retain preview options: %v", err)
	}
	invalid := url.Values{"replace_json": {"not-json"}}
	invalidRequest := httptest.NewRequest(http.MethodPost, "/books/"+result.Book.ID+"/txt-preview", strings.NewReader(invalid.Encode()))
	invalidRequest.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	invalidResponse := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(invalidResponse, invalidRequest)
	if invalidResponse.Code != http.StatusBadRequest || !strings.Contains(invalidResponse.Body.String(), "replacement rules must be valid JSON") {
		t.Fatalf("invalid replacement rules = %d, %q", invalidResponse.Code, invalidResponse.Body.String())
	}
}

func TestBookDetailShowsNestedEPUBTOC(t *testing.T) {
	handler, service, _, _ := newHTTPTestHandler(t)
	data := epubArchiveForHTTP(t, map[string]string{
		"META-INF/container.xml": `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
		"book.opf":               `<package xmlns="http://www.idpf.org/2007/opf"><metadata/><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest><spine><itemref idref="c"/></spine></package>`,
		"c.xhtml":                `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1 id="one">正文</h1><p id="two">内容</p><p id="three">内容</p></body></html>`,
		"nav.xhtml":              `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="c.xhtml#one">第一层</a><ol><li><a href="c.xhtml#two">第二层</a><ol><li><a href="c.xhtml#three">第三层 &amp; 附注</a></li></ol></li></ol></li></ol></nav></body></html>`,
	})
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "nested.epub", Reader: bytes.NewReader(data)})
	if err != nil {
		t.Fatal(err)
	}
	page := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(page, httptest.NewRequest(http.MethodGet, "/books/"+result.Book.ID, nil))
	for _, want := range []string{"EPUB compatibility: passed", "第一层 — c.xhtml#one", "第二层 — c.xhtml#two", "第三层 &amp; 附注 — c.xhtml#three"} {
		if page.Code != http.StatusOK || !strings.Contains(page.Body.String(), want) {
			t.Fatalf("EPUB detail missing %q (status %d)", want, page.Code)
		}
	}
}

func TestIncompatibleEPUBShowsStructuredReportAndBlocksGeneration(t *testing.T) {
	handler, service, _, _ := newHTTPTestHandler(t)
	data := epubArchiveForHTTP(t, map[string]string{
		"META-INF/container.xml": `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="missing.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
	})
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "bad.epub", Reader: bytes.NewReader(data)})
	if err != nil {
		t.Fatal(err)
	}
	page := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(page, httptest.NewRequest(http.MethodGet, "/books/"+result.Book.ID, nil))
	if page.Code != http.StatusOK || !strings.Contains(page.Body.String(), "EPUB compatibility: failed") || !strings.Contains(page.Body.String(), "package_resource_missing") || strings.Contains(page.Body.String(), "Queue generation") {
		t.Fatalf("EPUB detail = %d, %q", page.Code, page.Body.String())
	}
	form := url.Values{"format": {"azw3"}}
	request := httptest.NewRequest(http.MethodPost, "/books/"+result.Book.ID+"/generate", strings.NewReader(form.Encode()))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, request)
	if response.Code != http.StatusSeeOther || !strings.Contains(response.Header().Get("Location"), "epub_incompatible") {
		t.Fatalf("blocked generation = %d, %q", response.Code, response.Header().Get("Location"))
	}
}

func TestSettingsPageAndKindleEPUBToggleTakeEffectImmediately(t *testing.T) {
	handler, service, _, _ := newHTTPTestHandler(t)
	data := epubArchiveForHTTP(t, map[string]string{
		"META-INF/container.xml": `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
		"book.opf":               `<package xmlns="http://www.idpf.org/2007/opf"><metadata/><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>`,
		"c.xhtml":                `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>正文</p></body></html>`,
	})
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "book.epub", Reader: bytes.NewReader(data)})
	if err != nil {
		t.Fatal(err)
	}
	before := httptest.NewRecorder()
	handler.KindleMux().ServeHTTP(before, httptest.NewRequest(http.MethodGet, "/?all=1", nil))
	if strings.Contains(before.Body.String(), result.Book.DisplayName) {
		t.Fatalf("EPUB shown before toggle: %q", before.Body.String())
	}
	blockedDownload := httptest.NewRecorder()
	handler.KindleMux().ServeHTTP(blockedDownload, httptest.NewRequest(http.MethodGet, "/files/"+result.Book.Original.ID+"/download", nil))
	if blockedDownload.Code != http.StatusNotFound {
		t.Fatalf("EPUB download before toggle status = %d", blockedDownload.Code)
	}
	values, err := handler.settings.Current(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	settingsForm := url.Values{
		"author": {values.Author}, "language": {values.Language}, "cover": {"1"},
		"h1_regex": {values.TXT.H1Regex}, "h2_regex": {values.TXT.H2Regex}, "split_level": {"2"},
		"merge_lines": {"1"}, "trim_blank_lines": {"1"}, "replace_json": {"[]"},
		"line_height": {"1.8"}, "paragraph_indent": {values.Style.ParagraphIndent},
		"paragraph_spacing": {values.Style.ParagraphSpacing}, "text_align": {values.Style.TextAlign},
		"kindle_show_epub": {"1"}, "proofread_batch_size": {"12000"}, "proofread_concurrency": {"3"},
	}
	settingsRequest := httptest.NewRequest(http.MethodPost, "/settings", strings.NewReader(settingsForm.Encode()))
	settingsRequest.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	settingsResponse := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(settingsResponse, settingsRequest)
	if settingsResponse.Code != http.StatusSeeOther || !strings.Contains(settingsResponse.Header().Get("Location"), "saved") {
		t.Fatalf("settings save = %d, %q", settingsResponse.Code, settingsResponse.Header().Get("Location"))
	}
	after := httptest.NewRecorder()
	handler.KindleMux().ServeHTTP(after, httptest.NewRequest(http.MethodGet, "/?all=1", nil))
	if after.Code != http.StatusOK || !strings.Contains(after.Body.String(), result.Book.DisplayName) || !strings.Contains(after.Body.String(), "EPUB") {
		t.Fatalf("EPUB after toggle = %d, %q", after.Code, after.Body.String())
	}
	allowedDownload := httptest.NewRecorder()
	handler.KindleMux().ServeHTTP(allowedDownload, httptest.NewRequest(http.MethodGet, "/files/"+result.Book.Original.ID+"/download", nil))
	if allowedDownload.Code != http.StatusOK || !bytes.Equal(allowedDownload.Body.Bytes(), data) {
		t.Fatalf("EPUB download after toggle = %d, %d bytes", allowedDownload.Code, allowedDownload.Body.Len())
	}
	page := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(page, httptest.NewRequest(http.MethodGet, "/settings", nil))
	if page.Code != http.StatusOK || !strings.Contains(page.Body.String(), "Global settings") || !strings.Contains(page.Body.String(), "Codex CLI") || !strings.Contains(page.Body.String(), "Database schema") || !strings.Contains(page.Body.String(), "same persistent FIFO") {
		t.Fatalf("settings page = %d, %q", page.Code, page.Body.String())
	}
	check := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(check, httptest.NewRequest(http.MethodPost, "/settings/check-codex", nil))
	if check.Code != http.StatusSeeOther || !strings.Contains(check.Header().Get("Location"), "Codex+check+passed") {
		t.Fatalf("Codex check = %d, %q", check.Code, check.Header().Get("Location"))
	}
}

func TestBookFormDoesNotPersistPerBookConversionSettings(t *testing.T) {
	handler, service, taskService, _ := newHTTPTestHandler(t)
	values, err := handler.settings.Current(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	values.Style.LineHeight = 1.9
	values.TXT.DropRegex = []string{`^全局广告$`}
	values.TXT.Replace = []txtconfig.ReplaceRule{{Pattern: "全局错字", With: "全局正字"}}
	if err := handler.settings.Save(context.Background(), values); err != nil {
		t.Fatal(err)
	}
	result, err := service.Import(context.Background(), library.ImportRequest{Filename: "book.txt", Reader: strings.NewReader("第一章\n正文")})
	if err != nil {
		t.Fatal(err)
	}
	form := url.Values{
		"format": {"epub"}, "line_height": {"2.4"},
		"drop_regex":   {"^本次广告$\n^本次推广$"},
		"replace_json": {`[{"pattern":"本次错字","with":"本次正字"}]`},
	}
	request := httptest.NewRequest(http.MethodPost, "/books/"+result.Book.ID+"/generate", strings.NewReader(form.Encode()))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(response, request)
	if response.Code != http.StatusSeeOther {
		t.Fatalf("generate status = %d", response.Code)
	}
	tasks, err := taskService.List(context.Background(), result.Book.ID)
	if err != nil || len(tasks) != 1 {
		t.Fatalf("task snapshot = %#v, %v", tasks, err)
	}
	var params generation.Parameters
	if err := json.Unmarshal([]byte(tasks[0].ParametersJSON), &params); err != nil || params.Style.LineHeight != 2.4 {
		t.Fatalf("task parameters = %#v, %v", params, err)
	}
	if len(params.TXT.DropRegex) != 2 || params.TXT.DropRegex[0] != `^本次广告$` || len(params.TXT.Replace) != 1 || params.TXT.Replace[0].Pattern != "本次错字" || params.TXT.Replace[0].With != "本次正字" {
		t.Fatalf("task cleaning rules = %#v, %#v", params.TXT.DropRegex, params.TXT.Replace)
	}
	detail := httptest.NewRecorder()
	handler.WebMux().ServeHTTP(detail, httptest.NewRequest(http.MethodGet, "/books/"+result.Book.ID, nil))
	if detail.Code != http.StatusOK ||
		!strings.Contains(detail.Body.String(), `name="line_height" value="1.9"`) ||
		!strings.Contains(detail.Body.String(), `^全局广告$`) ||
		!strings.Contains(detail.Body.String(), `全局错字`) ||
		strings.Contains(detail.Body.String(), `name="line_height" value="2.4"`) ||
		strings.Contains(detail.Body.String(), `^本次广告$`) ||
		strings.Contains(detail.Body.String(), `本次错字`) {
		t.Fatalf("book defaults = %d, %q", detail.Code, detail.Body.String())
	}
}

func epubArchiveForHTTP(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buffer bytes.Buffer
	writer := zip.NewWriter(&buffer)
	for name, content := range files {
		entry, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(entry, content); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func TestNewHandlerRequiresCoreServices(t *testing.T) {
	handler, _, _, _ := newHTTPTestHandler(t)
	tests := []struct {
		name  string
		build func()
	}{
		{"library", func() { NewHandler(nil, handler.generation, handler.tasks, handler.settings, handler.proofreads) }},
		{"generation", func() { NewHandler(handler.library, nil, handler.tasks, handler.settings, handler.proofreads) }},
		{"task", func() { NewHandler(handler.library, handler.generation, nil, handler.settings, handler.proofreads) }},
		{"settings", func() { NewHandler(handler.library, handler.generation, handler.tasks, nil, handler.proofreads) }},
		{"proofread", func() { NewHandler(handler.library, handler.generation, handler.tasks, handler.settings, nil) }},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			defer func() {
				if recover() == nil {
					t.Fatal("NewHandler accepted a missing core service")
				}
			}()
			test.build()
		})
	}
}

func newHTTPTestHandler(t *testing.T) (Handler, *library.Service, *task.Service, *store.Store) {
	t.Helper()
	storage, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	service := library.New(storage)
	t.Cleanup(func() {
		_ = service.Close()
		_ = storage.Close()
	})
	taskService := task.NewService(storage)
	settingsService := appsettings.New(storage, txtconfig.Defaults(), appsettings.Runtime{LibraryDir: storage.Root(), LibrarySource: "test"})
	if err := settingsService.Initialize(context.Background()); err != nil {
		t.Fatal(err)
	}
	generationService := generation.NewService(service, taskService, settingsService)
	proofreadService := proofread.NewService(storage, service, taskService, settingsService)
	handler := NewHandler(service, generationService, taskService, settingsService, proofreadService)
	handler.CheckCodex = func(context.Context) (string, error) { return "Logged in for test", nil }
	handler.Diagnostics = func(context.Context) proofread.DependencyDiagnostics {
		return proofread.DependencyDiagnostics{PythonPath: "/python3", PythonVersion: "Python test", CodexPath: "/codex", CodexVersion: "codex test"}
	}
	return handler, service, taskService, storage
}

func allHTTPTestBooks(t *testing.T, service *library.Service) []library.Book {
	t.Helper()
	page, err := service.ListBooks(context.Background(), library.BookQuery{PageSize: 100})
	if err != nil {
		t.Fatal(err)
	}
	return page.Books
}

func multipartRequest(t *testing.T, target, name, content string) *http.Request {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("file", name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.WriteString(part, content); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, target, &body)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	return request
}
