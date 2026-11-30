package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/mynotes/backend/internal/api"
	"github.com/mynotes/backend/internal/config"
	"github.com/mynotes/backend/internal/events"
	"github.com/mynotes/backend/internal/storage"
	"github.com/mynotes/backend/migrations"
)

func main() {
	cfg := config.Load()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	poolCfg, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("invalid DATABASE_URL: %v", err)
	}
	poolCfg.MaxConns = 16
	poolCfg.MinConns = 1
	poolCfg.MaxConnIdleTime = 5 * time.Minute

	var pool *pgxpool.Pool
	for attempt := 1; attempt <= 20; attempt++ {
		pool, err = pgxpool.NewWithConfig(ctx, poolCfg)
		if err == nil {
			if pingErr := pool.Ping(ctx); pingErr == nil {
				break
			} else {
				err = pingErr
				pool.Close()
			}
		}
		if ctx.Err() != nil {
			log.Fatalf("startup cancelled: %v", ctx.Err())
		}
		log.Printf("waiting for PostgreSQL 18 (attempt %d/20): %v", attempt, err)
		time.Sleep(1500 * time.Millisecond)
	}
	if err != nil {
		log.Fatalf("failed to connect to PostgreSQL: %v", err)
	}
	defer pool.Close()

	if err := migrations.Run(ctx, pool); err != nil {
		log.Fatalf("database migration failed: %v", err)
	}

	blobStore, err := storage.NewBlobStore(cfg)
	if err != nil {
		log.Fatalf("blob storage init failed: %v", err)
	}

	broker := events.NewBroker()
	srv := api.NewServer(cfg, pool, blobStore, broker)

	httpSrv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           srv,
		ReadHeaderTimeout: 15 * time.Second,
		WriteTimeout:      120 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	go func() {
		log.Printf("My Notes self-hosted backend listening on :%s (storage=%s)", cfg.Port, cfg.StorageBackend)
		if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("http server error: %v", err)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(shutdownCtx)
}
