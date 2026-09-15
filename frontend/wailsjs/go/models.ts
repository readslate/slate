export namespace main {
	
	export class ArticleDTO {
	    id: string;
	    url: string;
	    canonicalUrl: string;
	    title: string;
	    description: string;
	    publisher: string;
	    authors: string[];
	    tags: string[];
	    // Go type: time
	    publishedAt?: any;
	    // Go type: time
	    modifiedAt?: any;
	    contentHtml: string;
	    wordCount: number;
	    readingTimeSeconds: number;
	    status: string;
	    language: string;
	    // Go type: time
	    createdAt: any;
	
	    static createFrom(source: any = {}) {
	        return new ArticleDTO(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.url = source["url"];
	        this.canonicalUrl = source["canonicalUrl"];
	        this.title = source["title"];
	        this.description = source["description"];
	        this.publisher = source["publisher"];
	        this.authors = source["authors"];
	        this.tags = source["tags"];
	        this.publishedAt = this.convertValues(source["publishedAt"], null);
	        this.modifiedAt = this.convertValues(source["modifiedAt"], null);
	        this.contentHtml = source["contentHtml"];
	        this.wordCount = source["wordCount"];
	        this.readingTimeSeconds = source["readingTimeSeconds"];
	        this.status = source["status"];
	        this.language = source["language"];
	        this.createdAt = this.convertValues(source["createdAt"], null);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ArticleListItem {
	    id: string;
	    title: string;
	    description: string;
	    publisher: string;
	    authors: string[];
	    // Go type: time
	    publishedAt?: any;
	    readingTime: number;
	    status: string;
	
	    static createFrom(source: any = {}) {
	        return new ArticleListItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.description = source["description"];
	        this.publisher = source["publisher"];
	        this.authors = source["authors"];
	        this.publishedAt = this.convertValues(source["publishedAt"], null);
	        this.readingTime = source["readingTime"];
	        this.status = source["status"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

