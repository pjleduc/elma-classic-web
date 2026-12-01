// Compatibility shims for building the 2000-era Win32/Watcom source with
// Emscripten (wasm32: int/long/pointer are 32-bit, matching Win32).
#pragma once
#ifndef ELMA_COMPAT_H
#define ELMA_COMPAT_H

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>
#include <ctype.h>
#include <sys/stat.h>

#ifdef __cplusplus
extern "C++" {
#endif

static inline char* elma_itoa_impl( long v, char* buf, int radix ) {
	if( radix == 10 ) { sprintf( buf, "%ld", v ); return buf; }
	if( radix == 16 ) { sprintf( buf, "%lx", v ); return buf; }
	// generic
	char tmp[40]; int n = 0; unsigned long u = (v < 0 && radix == 10) ? -v : (unsigned long)v;
	do { int d = u % radix; tmp[n++] = d < 10 ? '0'+d : 'a'+d-10; u /= radix; } while( u );
	int k = 0; if( v < 0 && radix == 10 ) buf[k++] = '-';
	while( n ) buf[k++] = tmp[--n];
	buf[k] = 0; return buf;
}
#define itoa(v,b,r)  elma_itoa_impl( (long)(v), (b), (r) )
#define ltoa(v,b,r)  elma_itoa_impl( (long)(v), (b), (r) )

#define strcmpi  strcasecmp
#define stricmp  strcasecmp
#define strnicmp strncasecmp
#define _strnicmp strncasecmp
#define _fstrnicmp strncasecmp
#define _stricmp strcasecmp
#define _strcmpi strcasecmp

struct _finddata_t { unsigned attrib; long time_create, time_access, time_write; unsigned long size; char name[260]; };
long _findfirst( const char* pattern, struct _finddata_t* fd );
int _findnext( long handle, struct _finddata_t* fd );
int _findclose( long handle );

static inline char* elma_strupr( char* s ) { for( char* p = s; *p; p++ ) *p = toupper( *p ); return s; }
static inline char* elma_strlwr( char* s ) { for( char* p = s; *p; p++ ) *p = tolower( *p ); return s; }
#define strupr elma_strupr
#define strlwr elma_strlwr

static inline long filelength( int fd ) {
	struct stat st;
	if( fstat( fd, &st ) != 0 ) return -1;
	return (long)st.st_size;
}

// The game's file names are mixed case (e.g. "Lev\\QWQUU001.LEV"); the
// virtual filesystem is case sensitive, so every path goes through here.
const char* elma_path( const char* p );
FILE* elma_fopen( const char* p, const char* m );
int elma_access( const char* p, int mode );
#define fopen  elma_fopen
#define access elma_access

#ifdef __cplusplus
}
#endif

#endif
