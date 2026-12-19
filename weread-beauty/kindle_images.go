package main

import (
	"bufio"
	"log"
	"net/http"
	"regexp"
	"strings"
)

// Mesquite validates each HTTPS image independently of the Go proxy.
// Keep the host in the path because the shelf chooses avatar size by host.
const kindleImagePrefix = "/__wb__/image/"
const blankImage = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="

var kindleImageHosts = [...]string{"wx.qlogo.cn", "res.weread.qq.com", "static.reader.qq.com"}

func kindleImageHost(host string) bool {
	for _, allowed := range kindleImageHosts {
		if host == allowed {
			return true
		}
	}
	return false
}

var kindleImages = func() *strings.Replacer {
	// An account without an avatar uses a remote default SVG. Avoid serving
	// active SVG documents under the same origin as the reader.
	const defaultAvatar = "res.mail.qq.com/node/wr/wrpage/style/images/independent/widget/common/avatar/Default.svg"
	var pairs []string
	for _, slash := range []string{"/", "\\u002F", "\\u002f", "\\/"} {
		for _, scheme := range []string{"https:", "http:", ""} {
			prefix := scheme + slash + slash
			pairs = append(pairs, prefix+strings.ReplaceAll(defaultAvatar, "/", slash), blankImage)
			if scheme == "http:" || slash != "/" {
				pairs = append(pairs, prefix+cdnHost+slash, cdnPrefix+"/")
			}
			for _, host := range kindleImageHosts {
				pairs = append(pairs, prefix+host+slash, kindleImagePrefix+host+"/")
			}
			// The shelf client uses this alias for older covers.
			pairs = append(pairs, prefix+"wfqqreader.3g.qq.com"+slash, kindleImagePrefix+"static.reader.qq.com/")
		}
	}
	return strings.NewReplacer(pairs...)
}()

// A shelf can also contain third-party avatar and cover URLs in server
// markup or in Nuxt's initial book list. Keep the title and link, but
// don't send Mesquite to hosts outside the fixed image proxy allowlist.
var externalShelfImage = regexp.MustCompile(`(?i)(<img\b[^<>]*?\ssrc\s*=\s*|\b(?:avatar|cover)["']?\s*:\s*)(["'])(?:https?:)?(?:/|\\/|\\u002f){2}[^"'<>\s]+`)

func localShelfImages(s string) string {
	count := 0
	s = externalShelfImage.ReplaceAllStringFunc(s, func(match string) string {
		count++
		return externalShelfImage.ReplaceAllString(match, "${1}${2}"+blankImage)
	})
	log.Printf("Kindle shelf: external image placeholders=%d", count)
	return s
}

// Never forward redirects, cookies or active content from image servers.
// Only stream recognized raster files and leave personalized images uncached.
func (p *proxy) serveKindleImage(w http.ResponseWriter, r *http.Request, resp *http.Response) {
	if resp.StatusCode != http.StatusOK || resp.ContentLength > maxResponse || resp.Header.Get("Content-Encoding") != "" {
		p.badGateway(w)
		return
	}
	if r.Method == http.MethodHead {
		w.WriteHeader(http.StatusOK)
		return
	}
	body := bufio.NewReader(resp.Body)
	header, _ := body.Peek(512)
	typ := http.DetectContentType(header)
	switch typ {
	case "image/jpeg", "image/png", "image/gif", "image/webp":
		w.Header().Set("Content-Type", typ)
		p.stream(w, r, http.StatusOK, typ, body)
	default:
		p.badGateway(w)
	}
}
